/**
 * Migration 003 — Votações eletrônicas (núcleo de integridade) e discursos.
 */
export default {
  name: '003-votacoes-discursos',
  up: async ({ context: queryInterface }) => {
    await queryInterface.sequelize.query(`
      -- =========================================================
      -- VOTAÇÕES
      -- =========================================================
      CREATE TABLE votacoes (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        sessao_id uuid NOT NULL REFERENCES sessoes(id) ON DELETE CASCADE,
        titulo varchar(240),
        modalidade varchar(15) NOT NULL DEFAULT 'nominal' CHECK (modalidade IN ('nominal','simbolica')),
        secreta boolean NOT NULL DEFAULT false,
        em_bloco boolean NOT NULL DEFAULT false,
        turno int NOT NULL DEFAULT 1 CHECK (turno IN (1,2)),
        votacao_origem_id uuid REFERENCES votacoes(id),
        status varchar(15) NOT NULL DEFAULT 'preparada' CHECK (status IN ('preparada','aberta','encerrada','cancelada')),
        aberta_em timestamptz,
        encerra_em timestamptz,
        encerrada_em timestamptz,
        duracao_seg int CHECK (duracao_seg IS NULL OR duracao_seg > 0),
        criado_por uuid,
        aberta_por uuid,
        encerrada_por uuid,
        resultado_manual varchar(15) CHECK (resultado_manual IS NULL OR resultado_manual IN ('aprovada','rejeitada')),
        quorum_presente_abertura int,
        total_membros_snapshot int,
        observacao text,
        criado_em timestamptz NOT NULL DEFAULT now(),
        atualizado_em timestamptz NOT NULL DEFAULT now()
      );
      -- Apenas uma votação aberta por sessão
      CREATE UNIQUE INDEX ux_votacao_aberta_sessao ON votacoes (sessao_id) WHERE status = 'aberta';
      CREATE INDEX ix_votacoes_sessao ON votacoes (sessao_id);
      CREATE INDEX ix_votacoes_status ON votacoes (status);

      CREATE TABLE votacao_materias (
        votacao_id uuid NOT NULL REFERENCES votacoes(id) ON DELETE CASCADE,
        materia_id uuid NOT NULL REFERENCES materias(id),
        pauta_item_id uuid REFERENCES pauta_itens(id) ON DELETE SET NULL,
        ordem int NOT NULL DEFAULT 0,
        PRIMARY KEY (votacao_id, materia_id)
      );
      CREATE INDEX ix_votacao_materias_materia ON votacao_materias (materia_id);

      ALTER TABLE materias_tramitacoes
        ADD CONSTRAINT fk_tramitacao_votacao FOREIGN KEY (votacao_id) REFERENCES votacoes(id) ON DELETE SET NULL;

      -- Snapshot imutável das regras no momento da preparação/abertura
      CREATE TABLE votacao_regras (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        votacao_id uuid NOT NULL UNIQUE REFERENCES votacoes(id) ON DELETE CASCADE,
        tipo_maioria varchar(25) NOT NULL
          CHECK (tipo_maioria IN ('simples','absoluta','qualificada','quorum_especifico')),
        base_calculo varchar(25) NOT NULL DEFAULT 'membros_legislatura'
          CHECK (base_calculo IN ('membros_legislatura','presentes','aptos')),
        fracao_numerador int CHECK (fracao_numerador IS NULL OR fracao_numerador > 0),
        fracao_denominador int CHECK (fracao_denominador IS NULL OR fracao_denominador > 0),
        votos_minimos int CHECK (votos_minimos IS NULL OR votos_minimos > 0),
        permitir_abstencao boolean NOT NULL DEFAULT true,
        quorum_presenca int CHECK (quorum_presenca IS NULL OR quorum_presenca > 0),
        permitir_presidente boolean NOT NULL DEFAULT true,
        desempate varchar(15) NOT NULL DEFAULT 'rejeicao'
          CHECK (desempate IN ('rejeicao','aprovacao','presidente')),
        descricao text,
        criado_em timestamptz NOT NULL DEFAULT now(),
        CHECK (fracao_numerador IS NULL OR fracao_denominador IS NULL OR fracao_numerador <= fracao_denominador)
      );

      CREATE TABLE votacao_participantes (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        votacao_id uuid NOT NULL REFERENCES votacoes(id) ON DELETE CASCADE,
        vereador_id uuid NOT NULL REFERENCES vereadores(id),
        situacao varchar(15) NOT NULL DEFAULT 'apto' CHECK (situacao IN ('apto','impedido','ausente','suspenso')),
        motivo text,
        votou_em timestamptz,
        criado_em timestamptz NOT NULL DEFAULT now(),
        atualizado_em timestamptz NOT NULL DEFAULT now(),
        UNIQUE (votacao_id, vereador_id)
      );
      CREATE INDEX ix_votacao_participantes_votacao ON votacao_participantes (votacao_id);

      -- Votos públicos (nominais). Imutáveis por trigger.
      CREATE TABLE votacao_votos (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        votacao_id uuid NOT NULL REFERENCES votacoes(id) ON DELETE CASCADE,
        vereador_id uuid NOT NULL REFERENCES vereadores(id),
        voto varchar(10) NOT NULL CHECK (voto IN ('sim','nao','abstencao')),
        registrado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
        dispositivo_id uuid,
        ip varchar(64),
        sessao_autenticacao_id uuid,
        UNIQUE (votacao_id, vereador_id)
      );
      CREATE INDEX ix_votacao_votos_votacao ON votacao_votos (votacao_id);

      -- Votos sigilosos: SEM identidade, SEM horário, SEM dispositivo/IP.
      -- A participação (quem votou) fica exclusivamente em votacao_participantes.votou_em.
      CREATE TABLE votos_sigilosos (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        votacao_id uuid NOT NULL REFERENCES votacoes(id) ON DELETE CASCADE,
        voto varchar(10) NOT NULL CHECK (voto IN ('sim','nao','abstencao'))
      );
      CREATE INDEX ix_votos_sigilosos_votacao ON votos_sigilosos (votacao_id);

      CREATE TABLE votacao_eventos (
        id bigserial PRIMARY KEY,
        votacao_id uuid NOT NULL REFERENCES votacoes(id) ON DELETE CASCADE,
        tipo varchar(30) NOT NULL,
        dados jsonb,
        usuario_id uuid,
        criado_em timestamptz NOT NULL DEFAULT clock_timestamp()
      );
      CREATE INDEX ix_votacao_eventos_votacao ON votacao_eventos (votacao_id, criado_em);

      CREATE TABLE votacao_resultados (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        votacao_id uuid NOT NULL UNIQUE REFERENCES votacoes(id) ON DELETE CASCADE,
        resultado varchar(15) NOT NULL CHECK (resultado IN ('aprovada','rejeitada','empate','pendente','cancelada')),
        sim int NOT NULL DEFAULT 0 CHECK (sim >= 0),
        nao int NOT NULL DEFAULT 0 CHECK (nao >= 0),
        abstencao int NOT NULL DEFAULT 0 CHECK (abstencao >= 0),
        ausentes int NOT NULL DEFAULT 0 CHECK (ausentes >= 0),
        impedidos int NOT NULL DEFAULT 0 CHECK (impedidos >= 0),
        total_votos int NOT NULL DEFAULT 0 CHECK (total_votos >= 0),
        total_aptos int NOT NULL DEFAULT 0 CHECK (total_aptos >= 0),
        total_membros int NOT NULL DEFAULT 0 CHECK (total_membros >= 0),
        quorum_exigido int NOT NULL DEFAULT 0,
        quorum_presente int NOT NULL DEFAULT 0,
        tipo_maioria varchar(25),
        base_calculo varchar(25),
        base_valor int,
        minimo_votos int,
        criterio text,
        calculado_em timestamptz NOT NULL DEFAULT now(),
        calculado_por uuid,
        desempate_voto varchar(10) CHECK (desempate_voto IS NULL OR desempate_voto IN ('sim','nao')),
        desempate_por uuid,
        desempate_em timestamptz,
        hash char(64) NOT NULL
      );

      -- =========================================================
      -- DISCURSOS
      -- =========================================================
      CREATE TABLE tipos_discursos (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        nome varchar(100) NOT NULL,
        slug varchar(60) NOT NULL,
        tempo_padrao_seg int NOT NULL DEFAULT 600 CHECK (tempo_padrao_seg > 0),
        tempo_max_seg int CHECK (tempo_max_seg IS NULL OR tempo_max_seg > 0),
        ativo boolean NOT NULL DEFAULT true,
        criado_em timestamptz NOT NULL DEFAULT now(),
        atualizado_em timestamptz NOT NULL DEFAULT now(),
        excluido_em timestamptz
      );
      CREATE UNIQUE INDEX ux_tipos_discursos_slug ON tipos_discursos (slug) WHERE excluido_em IS NULL;

      CREATE TABLE discurso_inscricoes (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        sessao_id uuid NOT NULL REFERENCES sessoes(id) ON DELETE CASCADE,
        vereador_id uuid NOT NULL REFERENCES vereadores(id),
        tipo_discurso_id uuid NOT NULL REFERENCES tipos_discursos(id),
        materia_id uuid REFERENCES materias(id),
        ordem int NOT NULL,
        status varchar(15) NOT NULL DEFAULT 'inscrito'
          CHECK (status IN ('inscrito','em_fala','concluido','cancelado','ausente')),
        tempo_solicitado_seg int CHECK (tempo_solicitado_seg IS NULL OR tempo_solicitado_seg > 0),
        criado_por uuid,
        criado_em timestamptz NOT NULL DEFAULT now(),
        atualizado_em timestamptz NOT NULL DEFAULT now()
      );
      ALTER TABLE discurso_inscricoes
        ADD CONSTRAINT ux_discursos_inscricoes_ordem UNIQUE (sessao_id, ordem) DEFERRABLE INITIALLY DEFERRED;
      CREATE INDEX ix_inscricoes_sessao ON discurso_inscricoes (sessao_id, status);

      CREATE TABLE discursos (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        sessao_id uuid NOT NULL REFERENCES sessoes(id) ON DELETE CASCADE,
        inscricao_id uuid REFERENCES discurso_inscricoes(id) ON DELETE SET NULL,
        vereador_id uuid NOT NULL REFERENCES vereadores(id),
        tipo_discurso_id uuid NOT NULL REFERENCES tipos_discursos(id),
        materia_id uuid REFERENCES materias(id),
        tempo_total_seg int NOT NULL CHECK (tempo_total_seg > 0),
        restante_ms bigint NOT NULL CHECK (restante_ms >= 0),
        iniciado_em timestamptz NOT NULL DEFAULT now(),
        pausado_em timestamptz,
        terminado_em timestamptz,
        termina_em timestamptz,
        status varchar(20) NOT NULL DEFAULT 'em_andamento' CHECK (status IN ('em_andamento','pausado','concluido')),
        interrompido_por_aparte_id uuid,
        alertas_enviados jsonb NOT NULL DEFAULT '[]'::jsonb,
        criado_por uuid,
        criado_em timestamptz NOT NULL DEFAULT now()
      );
      -- Apenas um discurso ativo (em fala ou pausado) por sessão
      CREATE UNIQUE INDEX ux_discurso_ativo_sessao ON discursos (sessao_id)
        WHERE status IN ('em_andamento','pausado');
      CREATE INDEX ix_discursos_sessao ON discursos (sessao_id, iniciado_em);

      CREATE TABLE discurso_eventos (
        id bigserial PRIMARY KEY,
        discurso_id uuid NOT NULL REFERENCES discursos(id) ON DELETE CASCADE,
        tipo varchar(40) NOT NULL,
        dados jsonb,
        usuario_id uuid,
        criado_em timestamptz NOT NULL DEFAULT clock_timestamp()
      );
      CREATE INDEX ix_discurso_eventos_discurso ON discurso_eventos (discurso_id, criado_em);

      CREATE TABLE discurso_apartes (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        discurso_id uuid NOT NULL REFERENCES discursos(id) ON DELETE CASCADE,
        vereador_id uuid NOT NULL REFERENCES vereadores(id),
        status varchar(15) NOT NULL DEFAULT 'solicitado'
          CHECK (status IN ('solicitado','autorizado','negado','encerrado','cancelado')),
        tempo_seg int NOT NULL DEFAULT 60 CHECK (tempo_seg > 0),
        solicitado_em timestamptz NOT NULL DEFAULT now(),
        respondido_em timestamptz,
        respondido_por uuid,
        termina_em timestamptz,
        encerrado_em timestamptz
      );
      CREATE UNIQUE INDEX ux_aparte_autorizado_discurso ON discurso_apartes (discurso_id) WHERE status = 'autorizado';
      CREATE UNIQUE INDEX ux_aparte_pendente_vereador ON discurso_apartes (discurso_id, vereador_id)
        WHERE status IN ('solicitado','autorizado');
      CREATE INDEX ix_apartes_discurso ON discurso_apartes (discurso_id);
    `);
  },
  down: async ({ context: queryInterface }) => {
    await queryInterface.sequelize.query(`
      ALTER TABLE materias_tramitacoes DROP CONSTRAINT IF EXISTS fk_tramitacao_votacao;
      DROP TABLE IF EXISTS discurso_apartes, discurso_eventos, discursos, discurso_inscricoes,
        tipos_discursos, votacao_resultados, votacao_eventos, votos_sigilosos, votacao_votos,
        votacao_participantes, votacao_regras, votacao_materias, votacoes CASCADE;
    `);
  },
};
