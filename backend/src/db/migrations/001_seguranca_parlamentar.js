/**
 * Migration 001 — Segurança, estrutura parlamentar, auditoria e configurações.
 */
export default {
  name: '001-seguranca-parlamentar',
  up: async ({ context: queryInterface }) => {
    await queryInterface.sequelize.query(`
      CREATE OR REPLACE FUNCTION sigep_set_atualizado_em() RETURNS trigger AS $$
      BEGIN
        NEW.atualizado_em = now();
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;

      -- =========================================================
      -- PERFIS E PERMISSÕES
      -- =========================================================
      CREATE TABLE perfis (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        nome varchar(80) NOT NULL,
        descricao text,
        sistema boolean NOT NULL DEFAULT false,
        superadmin boolean NOT NULL DEFAULT false,
        criado_em timestamptz NOT NULL DEFAULT now(),
        atualizado_em timestamptz NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX ux_perfis_nome ON perfis (lower(nome));

      CREATE TABLE permissoes (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        chave varchar(100) NOT NULL UNIQUE,
        modulo varchar(60) NOT NULL,
        descricao varchar(255) NOT NULL
      );

      CREATE TABLE perfil_permissoes (
        perfil_id uuid NOT NULL REFERENCES perfis(id) ON DELETE CASCADE,
        permissao_id uuid NOT NULL REFERENCES permissoes(id) ON DELETE CASCADE,
        PRIMARY KEY (perfil_id, permissao_id)
      );

      -- =========================================================
      -- ESTRUTURA PARLAMENTAR
      -- =========================================================
      CREATE TABLE partidos (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        nome varchar(120) NOT NULL,
        sigla varchar(20) NOT NULL,
        numero int NOT NULL CHECK (numero > 0 AND numero < 100),
        cor varchar(20),
        logo_url text,
        ativo boolean NOT NULL DEFAULT true,
        criado_em timestamptz NOT NULL DEFAULT now(),
        atualizado_em timestamptz NOT NULL DEFAULT now(),
        excluido_em timestamptz
      );
      CREATE UNIQUE INDEX ux_partidos_sigla ON partidos (upper(sigla)) WHERE excluido_em IS NULL;
      CREATE UNIQUE INDEX ux_partidos_numero ON partidos (numero) WHERE excluido_em IS NULL;

      CREATE TABLE legislaturas (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        numero int NOT NULL CHECK (numero > 0),
        ano_inicio int NOT NULL CHECK (ano_inicio >= 1900),
        ano_fim int NOT NULL CHECK (ano_fim >= ano_inicio),
        data_inicio date,
        data_fim date,
        numero_vagas int CHECK (numero_vagas IS NULL OR numero_vagas > 0),
        ativa boolean NOT NULL DEFAULT false,
        observacao text,
        criado_em timestamptz NOT NULL DEFAULT now(),
        atualizado_em timestamptz NOT NULL DEFAULT now(),
        excluido_em timestamptz
      );
      CREATE UNIQUE INDEX ux_legislaturas_numero ON legislaturas (numero) WHERE excluido_em IS NULL;
      CREATE UNIQUE INDEX ux_legislaturas_ativa ON legislaturas ((true)) WHERE ativa AND excluido_em IS NULL;

      CREATE TABLE vereadores (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        nome_completo varchar(180) NOT NULL,
        nome_parlamentar varchar(120) NOT NULL,
        foto_url text,
        cpf_hash char(64) NOT NULL,
        cpf_criptografado text NOT NULL,
        email varchar(180),
        telefone varchar(40),
        data_nascimento date,
        situacao varchar(20) NOT NULL DEFAULT 'ativo'
          CHECK (situacao IN ('ativo','afastado','licenciado','encerrado')),
        observacao text,
        criado_em timestamptz NOT NULL DEFAULT now(),
        atualizado_em timestamptz NOT NULL DEFAULT now(),
        excluido_em timestamptz
      );
      CREATE UNIQUE INDEX ux_vereadores_cpf ON vereadores (cpf_hash) WHERE excluido_em IS NULL;
      CREATE INDEX ix_vereadores_nome ON vereadores (nome_parlamentar);

      CREATE TABLE vereadores_legislaturas (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        vereador_id uuid NOT NULL REFERENCES vereadores(id),
        legislatura_id uuid NOT NULL REFERENCES legislaturas(id),
        partido_id uuid NOT NULL REFERENCES partidos(id),
        numero_partido int NOT NULL CHECK (numero_partido > 0),
        vaga_numero int NOT NULL CHECK (vaga_numero > 0),
        situacao varchar(20) NOT NULL DEFAULT 'exercicio'
          CHECK (situacao IN ('exercicio','licenciado','afastado','suplente','encerrado')),
        data_inicio date NOT NULL,
        data_fim date,
        substituto_de_id uuid REFERENCES vereadores_legislaturas(id),
        observacao text,
        criado_em timestamptz NOT NULL DEFAULT now(),
        atualizado_em timestamptz NOT NULL DEFAULT now(),
        CHECK (data_fim IS NULL OR data_fim >= data_inicio)
      );
      -- Uma única ocupação aberta por vaga/legislatura (preserva substituições no histórico)
      CREATE UNIQUE INDEX ux_vl_vaga_atual ON vereadores_legislaturas (legislatura_id, vaga_numero)
        WHERE data_fim IS NULL;
      CREATE INDEX ix_vl_vereador ON vereadores_legislaturas (vereador_id, legislatura_id);
      CREATE INDEX ix_vl_legislatura ON vereadores_legislaturas (legislatura_id);

      -- =========================================================
      -- USUÁRIOS, DISPOSITIVOS E SESSÕES DE AUTENTICAÇÃO
      -- =========================================================
      CREATE TABLE usuarios (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        nome varchar(150) NOT NULL,
        email varchar(180) NOT NULL,
        senha_hash text NOT NULL,
        ativo boolean NOT NULL DEFAULT true,
        deve_trocar_senha boolean NOT NULL DEFAULT false,
        vereador_id uuid REFERENCES vereadores(id),
        tentativas_falhas int NOT NULL DEFAULT 0,
        bloqueado_ate timestamptz,
        ultimo_login_em timestamptz,
        criado_em timestamptz NOT NULL DEFAULT now(),
        atualizado_em timestamptz NOT NULL DEFAULT now(),
        excluido_em timestamptz
      );
      CREATE UNIQUE INDEX ux_usuarios_email ON usuarios (lower(email)) WHERE excluido_em IS NULL;
      CREATE UNIQUE INDEX ux_usuarios_vereador ON usuarios (vereador_id)
        WHERE vereador_id IS NOT NULL AND excluido_em IS NULL;

      CREATE TABLE usuario_perfis (
        usuario_id uuid NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        perfil_id uuid NOT NULL REFERENCES perfis(id) ON DELETE CASCADE,
        PRIMARY KEY (usuario_id, perfil_id)
      );

      CREATE TABLE dispositivos (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        nome varchar(120) NOT NULL,
        descricao text,
        vereador_id uuid REFERENCES vereadores(id),
        codigo_ativacao_hash char(64),
        codigo_ativacao_expira_em timestamptz,
        segredo_hash char(64),
        ativado_em timestamptz,
        situacao varchar(20) NOT NULL DEFAULT 'pendente'
          CHECK (situacao IN ('pendente','ativo','bloqueado','inativo')),
        ultima_conexao_em timestamptz,
        ultimo_ip varchar(64),
        versao_app varchar(40),
        user_agent text,
        criado_em timestamptz NOT NULL DEFAULT now(),
        atualizado_em timestamptz NOT NULL DEFAULT now(),
        excluido_em timestamptz
      );
      CREATE UNIQUE INDEX ux_dispositivos_vereador ON dispositivos (vereador_id)
        WHERE vereador_id IS NOT NULL AND excluido_em IS NULL;
      CREATE INDEX ix_dispositivos_situacao ON dispositivos (situacao) WHERE excluido_em IS NULL;

      CREATE TABLE sessoes_autenticacao (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        usuario_id uuid NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        dispositivo_id uuid REFERENCES dispositivos(id) ON DELETE SET NULL,
        familia_id uuid NOT NULL,
        refresh_token_hash char(64) NOT NULL UNIQUE,
        criado_em timestamptz NOT NULL DEFAULT now(),
        expira_em timestamptz NOT NULL,
        revogado_em timestamptz,
        substituido_por uuid,
        motivo_revogacao varchar(60),
        ip varchar(64),
        user_agent text
      );
      CREATE INDEX ix_auth_usuario ON sessoes_autenticacao (usuario_id);
      CREATE INDEX ix_auth_familia ON sessoes_autenticacao (familia_id);

      -- =========================================================
      -- AUDITORIA (cadeia de hashes — append-only por trigger)
      -- =========================================================
      CREATE TABLE auditoria (
        id bigserial PRIMARY KEY,
        criado_em timestamptz NOT NULL,
        usuario_id uuid,
        usuario_nome varchar(150),
        usuario_email varchar(180),
        perfil varchar(160),
        acao varchar(100) NOT NULL,
        modulo varchar(60),
        entidade varchar(80),
        entidade_id varchar(100),
        descricao text,
        dados jsonb,
        ip varchar(64),
        user_agent text,
        dispositivo_id uuid,
        sessao_id uuid,
        justificativa text,
        hash_anterior char(64),
        hash char(64) NOT NULL
      );
      CREATE INDEX ix_auditoria_criado_em ON auditoria (criado_em DESC);
      CREATE INDEX ix_auditoria_usuario ON auditoria (usuario_id);
      CREATE INDEX ix_auditoria_acao ON auditoria (acao);
      CREATE INDEX ix_auditoria_sessao ON auditoria (sessao_id);
      CREATE INDEX ix_auditoria_entidade ON auditoria (entidade, entidade_id);

      CREATE TABLE auditoria_integridade (
        id int PRIMARY KEY CHECK (id = 1),
        ultimo_id bigint NOT NULL DEFAULT 0,
        ultimo_hash char(64) NOT NULL,
        total bigint NOT NULL DEFAULT 0,
        atualizado_em timestamptz NOT NULL DEFAULT now()
      );
      INSERT INTO auditoria_integridade (id, ultimo_id, ultimo_hash, total)
      VALUES (1, 0, repeat('0', 64), 0);

      CREATE TABLE logs_sistema (
        id bigserial PRIMARY KEY,
        nivel varchar(10) NOT NULL,
        origem varchar(80),
        mensagem text NOT NULL,
        contexto jsonb,
        criado_em timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX ix_logs_criado_em ON logs_sistema (criado_em DESC);

      -- =========================================================
      -- NOTIFICAÇÕES, CONFIGURAÇÕES E PAINEL
      -- =========================================================
      CREATE TABLE notificacoes (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        usuario_id uuid REFERENCES usuarios(id) ON DELETE CASCADE,
        tipo varchar(50) NOT NULL,
        titulo varchar(160) NOT NULL,
        mensagem text,
        dados jsonb,
        lida_em timestamptz,
        criado_em timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX ix_notificacoes_usuario ON notificacoes (usuario_id, lida_em);

      CREATE TABLE configuracoes (
        chave varchar(80) PRIMARY KEY,
        valor jsonb NOT NULL,
        descricao varchar(255),
        atualizado_em timestamptz NOT NULL DEFAULT now(),
        atualizado_por uuid
      );

      CREATE TABLE configuracoes_painel (
        id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        nome_institucional varchar(180),
        brasao_url text,
        logo_url text,
        cor_primaria varchar(20) NOT NULL DEFAULT '#0b2545',
        cor_secundaria varchar(20) NOT NULL DEFAULT '#c9a227',
        cor_fundo varchar(20) NOT NULL DEFAULT '#07172e',
        cor_destaque varchar(20) NOT NULL DEFAULT '#e8b93a',
        layout_parlamentares varchar(20) NOT NULL DEFAULT 'grade'
          CHECK (layout_parlamentares IN ('grade','lista')),
        tempo_exibicao_resultado_seg int NOT NULL DEFAULT 30 CHECK (tempo_exibicao_resultado_seg BETWEEN 5 AND 600),
        telas_automaticas boolean NOT NULL DEFAULT true,
        resolucao varchar(20) NOT NULL DEFAULT 'auto' CHECK (resolucao IN ('auto','fullhd','4k')),
        mostrar_fotos boolean NOT NULL DEFAULT true,
        atualizado_em timestamptz NOT NULL DEFAULT now(),
        atualizado_por uuid
      );

      INSERT INTO configuracoes_painel (id) VALUES (1);
    `);
  },
  down: async ({ context: queryInterface }) => {
    await queryInterface.sequelize.query(`
      DROP TABLE IF EXISTS configuracoes_painel, configuracoes, notificacoes, logs_sistema,
        auditoria_integridade, auditoria, sessoes_autenticacao, dispositivos, usuario_perfis,
        usuarios, vereadores_legislaturas, vereadores, legislaturas, partidos,
        perfil_permissoes, permissoes, perfis CASCADE;
    `);
  },
};
