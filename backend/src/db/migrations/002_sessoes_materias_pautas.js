/**
 * Migration 002 — Sessões legislativas, presença, matérias e pautas.
 */
export default {
  name: '002-sessoes-materias-pautas',
  up: async ({ context: queryInterface }) => {
    await queryInterface.sequelize.query(`
      -- =========================================================
      -- TIPOS DE SESSÃO E SESSÕES
      -- =========================================================
      CREATE TABLE tipos_sessoes (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        nome varchar(100) NOT NULL,
        sigla varchar(15) NOT NULL,
        etapas jsonb,
        ativo boolean NOT NULL DEFAULT true,
        criado_em timestamptz NOT NULL DEFAULT now(),
        atualizado_em timestamptz NOT NULL DEFAULT now(),
        excluido_em timestamptz
      );
      CREATE UNIQUE INDEX ux_tipos_sessoes_sigla ON tipos_sessoes (upper(sigla)) WHERE excluido_em IS NULL;

      CREATE TABLE sessoes (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        numero int NOT NULL CHECK (numero > 0),
        ano int NOT NULL CHECK (ano BETWEEN 2000 AND 2100),
        tipo_sessao_id uuid NOT NULL REFERENCES tipos_sessoes(id),
        legislatura_id uuid NOT NULL REFERENCES legislaturas(id),
        titulo varchar(200),
        data date NOT NULL,
        horario_previsto time NOT NULL,
        local varchar(160),
        presidente_id uuid REFERENCES vereadores(id),
        situacao varchar(20) NOT NULL DEFAULT 'agendada'
          CHECK (situacao IN ('agendada','em_preparacao','em_andamento','suspensa','encerrada','cancelada')),
        etapa_atual_chave varchar(60),
        inicio_em timestamptz,
        encerramento_em timestamptz,
        suspensa_em timestamptz,
        suspensao_motivo text,
        tela_telao varchar(30) NOT NULL DEFAULT 'auto',
        observacoes text,
        ata text,
        criado_por uuid,
        encerrado_por uuid,
        criado_em timestamptz NOT NULL DEFAULT now(),
        atualizado_em timestamptz NOT NULL DEFAULT now(),
        excluido_em timestamptz
      );
      CREATE UNIQUE INDEX ux_sessoes_numero ON sessoes (ano, numero) WHERE excluido_em IS NULL;
      CREATE INDEX ix_sessoes_data ON sessoes (data DESC);
      CREATE INDEX ix_sessoes_situacao ON sessoes (situacao) WHERE excluido_em IS NULL;

      CREATE TABLE sessao_secretarios (
        sessao_id uuid NOT NULL REFERENCES sessoes(id) ON DELETE CASCADE,
        vereador_id uuid NOT NULL REFERENCES vereadores(id),
        cargo varchar(40) NOT NULL DEFAULT 'secretario',
        PRIMARY KEY (sessao_id, vereador_id)
      );

      -- Snapshot dos parlamentares que compõem a sessão (preserva histórico)
      CREATE TABLE sessao_participantes (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        sessao_id uuid NOT NULL REFERENCES sessoes(id) ON DELETE CASCADE,
        vereador_id uuid NOT NULL REFERENCES vereadores(id),
        partido_sigla varchar(20),
        partido_nome varchar(120),
        numero_partido int,
        vaga_numero int,
        tipo varchar(20) NOT NULL DEFAULT 'membro',
        criado_em timestamptz NOT NULL DEFAULT now(),
        UNIQUE (sessao_id, vereador_id)
      );

      CREATE TABLE sessao_presencas (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        sessao_id uuid NOT NULL REFERENCES sessoes(id) ON DELETE CASCADE,
        vereador_id uuid NOT NULL REFERENCES vereadores(id),
        status varchar(20) NOT NULL DEFAULT 'ausente'
          CHECK (status IN ('presente','ausente','justificado','licenciado')),
        origem varchar(20) NOT NULL DEFAULT 'sistema'
          CHECK (origem IN ('tablet','operador','sistema')),
        registrado_em timestamptz,
        registrado_por_usuario_id uuid,
        dispositivo_id uuid,
        justificativa text,
        saida_em timestamptz,
        retorno_em timestamptz,
        observacao text,
        criado_em timestamptz NOT NULL DEFAULT now(),
        atualizado_em timestamptz NOT NULL DEFAULT now(),
        UNIQUE (sessao_id, vereador_id)
      );
      CREATE INDEX ix_presencas_sessao_status ON sessao_presencas (sessao_id, status);

      CREATE TABLE sessao_presenca_eventos (
        id bigserial PRIMARY KEY,
        sessao_id uuid NOT NULL REFERENCES sessoes(id) ON DELETE CASCADE,
        presenca_id uuid REFERENCES sessao_presencas(id) ON DELETE SET NULL,
        vereador_id uuid NOT NULL,
        tipo varchar(20) NOT NULL
          CHECK (tipo IN ('entrada','saida','retorno','justificativa','correcao','licenca')),
        status_anterior varchar(20),
        status_novo varchar(20),
        origem varchar(20),
        usuario_id uuid,
        dispositivo_id uuid,
        justificativa text,
        criado_em timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX ix_presenca_eventos_sessao ON sessao_presenca_eventos (sessao_id);

      CREATE TABLE sessao_etapas (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        sessao_id uuid NOT NULL REFERENCES sessoes(id) ON DELETE CASCADE,
        chave varchar(60) NOT NULL,
        nome varchar(120) NOT NULL,
        ordem int NOT NULL,
        status varchar(15) NOT NULL DEFAULT 'pendente'
          CHECK (status IN ('pendente','atual','concluida')),
        iniciada_em timestamptz,
        concluida_em timestamptz,
        responsavel_usuario_id uuid,
        observacao text,
        UNIQUE (sessao_id, chave),
        UNIQUE (sessao_id, ordem)
      );

      CREATE TABLE sessao_ocorrencias (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        sessao_id uuid NOT NULL REFERENCES sessoes(id) ON DELETE CASCADE,
        tipo varchar(30) NOT NULL DEFAULT 'informacao'
          CHECK (tipo IN ('informacao','suspensao','incidente','impedimento','outro')),
        descricao text NOT NULL,
        visivel_publico boolean NOT NULL DEFAULT false,
        criado_por uuid,
        criado_em timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE sessao_eventos (
        id bigserial PRIMARY KEY,
        sessao_id uuid NOT NULL REFERENCES sessoes(id) ON DELETE CASCADE,
        tipo varchar(50) NOT NULL,
        descricao text,
        dados jsonb,
        usuario_id uuid,
        criado_em timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX ix_sessao_eventos_sessao ON sessao_eventos (sessao_id, criado_em);

      -- =========================================================
      -- MATÉRIAS LEGISLATIVAS
      -- =========================================================
      CREATE TABLE comissoes (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        nome varchar(140) NOT NULL,
        sigla varchar(20) NOT NULL,
        ativo boolean NOT NULL DEFAULT true,
        criado_em timestamptz NOT NULL DEFAULT now(),
        atualizado_em timestamptz NOT NULL DEFAULT now(),
        excluido_em timestamptz
      );
      CREATE UNIQUE INDEX ux_comissoes_sigla ON comissoes (upper(sigla)) WHERE excluido_em IS NULL;

      CREATE TABLE tipos_materias (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        nome varchar(120) NOT NULL,
        sigla varchar(20) NOT NULL,
        ativo boolean NOT NULL DEFAULT true,
        criado_em timestamptz NOT NULL DEFAULT now(),
        atualizado_em timestamptz NOT NULL DEFAULT now(),
        excluido_em timestamptz
      );
      CREATE UNIQUE INDEX ux_tipos_materias_sigla ON tipos_materias (upper(sigla)) WHERE excluido_em IS NULL;

      CREATE TABLE materias (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        numero int NOT NULL CHECK (numero > 0),
        ano int NOT NULL CHECK (ano BETWEEN 2000 AND 2100),
        tipo_materia_id uuid NOT NULL REFERENCES tipos_materias(id),
        ementa text NOT NULL,
        texto_integral text,
        data_apresentacao date NOT NULL DEFAULT CURRENT_DATE,
        comissao_id uuid REFERENCES comissoes(id),
        situacao varchar(30) NOT NULL DEFAULT 'apresentada'
          CHECK (situacao IN ('apresentada','em_tramitacao','aguardando_votacao','em_discussao','em_votacao',
                              'aprovada','rejeitada','arquivada','retirada','adiada')),
        criado_por uuid,
        criado_em timestamptz NOT NULL DEFAULT now(),
        atualizado_em timestamptz NOT NULL DEFAULT now(),
        excluido_em timestamptz
      );
      CREATE UNIQUE INDEX ux_materias_numero ON materias (tipo_materia_id, ano, numero) WHERE excluido_em IS NULL;
      CREATE INDEX ix_materias_situacao ON materias (situacao) WHERE excluido_em IS NULL;
      CREATE INDEX ix_materias_data ON materias (data_apresentacao DESC);

      CREATE TABLE materias_autores (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        materia_id uuid NOT NULL REFERENCES materias(id) ON DELETE CASCADE,
        vereador_id uuid REFERENCES vereadores(id),
        nome_autor varchar(180),
        tipo varchar(15) NOT NULL DEFAULT 'autor' CHECK (tipo IN ('autor','coautor')),
        ordem int NOT NULL DEFAULT 0,
        criado_em timestamptz NOT NULL DEFAULT now(),
        CHECK (vereador_id IS NOT NULL OR nome_autor IS NOT NULL)
      );
      CREATE UNIQUE INDEX ux_materias_autores_vereador ON materias_autores (materia_id, vereador_id)
        WHERE vereador_id IS NOT NULL;
      CREATE INDEX ix_materias_autores_materia ON materias_autores (materia_id);

      CREATE TABLE materias_documentos (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        materia_id uuid NOT NULL REFERENCES materias(id) ON DELETE CASCADE,
        tipo varchar(30) NOT NULL DEFAULT 'anexo',
        titulo varchar(200) NOT NULL,
        arquivo_url text NOT NULL,
        nome_original varchar(255),
        mime varchar(100),
        tamanho_bytes bigint,
        criado_por uuid,
        criado_em timestamptz NOT NULL DEFAULT now(),
        excluido_em timestamptz
      );
      CREATE INDEX ix_materias_documentos_materia ON materias_documentos (materia_id);

      CREATE TABLE materias_tramitacoes (
        id bigserial PRIMARY KEY,
        materia_id uuid NOT NULL REFERENCES materias(id) ON DELETE CASCADE,
        situacao varchar(30),
        descricao text NOT NULL,
        sessao_id uuid REFERENCES sessoes(id) ON DELETE SET NULL,
        votacao_id uuid,
        usuario_id uuid,
        criado_em timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX ix_materias_tramitacoes_materia ON materias_tramitacoes (materia_id, criado_em);

      -- =========================================================
      -- PAUTA
      -- =========================================================
      CREATE TABLE pautas (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        sessao_id uuid NOT NULL UNIQUE REFERENCES sessoes(id) ON DELETE CASCADE,
        titulo varchar(180) NOT NULL DEFAULT 'Pauta da sessão',
        status varchar(15) NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho','publicada')),
        publicada_em timestamptz,
        criado_por uuid,
        criado_em timestamptz NOT NULL DEFAULT now(),
        atualizado_em timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE pauta_itens (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        pauta_id uuid NOT NULL REFERENCES pautas(id) ON DELETE CASCADE,
        materia_id uuid NOT NULL REFERENCES materias(id),
        ordem int NOT NULL,
        etapa varchar(30) NOT NULL DEFAULT 'ordem_do_dia' CHECK (etapa IN ('expediente','ordem_do_dia')),
        status varchar(20) NOT NULL DEFAULT 'pendente'
          CHECK (status IN ('pendente','em_discussao','discutida','em_votacao','votada','retirada','adiada')),
        observacao text,
        criado_em timestamptz NOT NULL DEFAULT now(),
        atualizado_em timestamptz NOT NULL DEFAULT now(),
        UNIQUE (pauta_id, materia_id)
      );
      ALTER TABLE pauta_itens
        ADD CONSTRAINT ux_pauta_itens_ordem UNIQUE (pauta_id, ordem) DEFERRABLE INITIALLY DEFERRED;
    `);
  },
  down: async ({ context: queryInterface }) => {
    await queryInterface.sequelize.query(`
      DROP TABLE IF EXISTS pauta_itens, pautas, materias_tramitacoes, materias_documentos,
        materias_autores, materias, tipos_materias, comissoes, sessao_eventos, sessao_ocorrencias,
        sessao_etapas, sessao_presenca_eventos, sessao_presencas, sessao_participantes,
        sessao_secretarios, sessoes, tipos_sessoes CASCADE;
    `);
  },
};
