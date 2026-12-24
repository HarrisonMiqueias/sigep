/**
 * Migration 004 — Integridade: triggers de atualização, tabelas somente-adição
 * e proteção do resultado de votação (desempate controlado).
 */
export default {
  name: '004-integridade-triggers',
  up: async ({ context: queryInterface }) => {
    await queryInterface.sequelize.query(`
      ALTER TABLE discursos
        ADD CONSTRAINT fk_discurso_aparte FOREIGN KEY (interrompido_por_aparte_id)
        REFERENCES discurso_apartes(id) ON DELETE SET NULL;

      -- =========================================================
      -- atualizado_em automático
      -- =========================================================
      DO $$
      DECLARE t text;
      BEGIN
        FOREACH t IN ARRAY ARRAY[
          'perfis','partidos','legislaturas','vereadores','vereadores_legislaturas','usuarios',
          'dispositivos','tipos_sessoes','sessoes','sessao_presencas','pautas','pauta_itens',
          'comissoes','tipos_materias','materias','votacoes','votacao_participantes',
          'tipos_discursos','discurso_inscricoes','configuracoes','configuracoes_painel'
        ]
        LOOP
          EXECUTE format('DROP TRIGGER IF EXISTS trg_atualizado_em ON %I', t);
          EXECUTE format(
            'CREATE TRIGGER trg_atualizado_em BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION sigep_set_atualizado_em()', t
          );
        END LOOP;
      END $$;

      -- =========================================================
      -- Tabelas somente-adição (append-only): UPDATE/DELETE/TRUNCATE bloqueados
      -- =========================================================
      CREATE OR REPLACE FUNCTION sigep_append_only() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'A tabela % é somente-adição: operação % não permitida', TG_TABLE_NAME, TG_OP
          USING ERRCODE = '55000';
      END;
      $$ LANGUAGE plpgsql;

      CREATE OR REPLACE FUNCTION sigep_append_only_truncate() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'A tabela % é somente-adição: TRUNCATE não permitido', TG_TABLE_NAME
          USING ERRCODE = '55000';
      END;
      $$ LANGUAGE plpgsql;

      DO $$
      DECLARE t text;
      BEGIN
        FOREACH t IN ARRAY ARRAY[
          'auditoria','votacao_eventos','votacao_votos','votos_sigilosos',
          'discurso_eventos','sessao_eventos','sessao_presenca_eventos','materias_tramitacoes'
        ]
        LOOP
          EXECUTE format('DROP TRIGGER IF EXISTS trg_append_only ON %I', t);
          EXECUTE format(
            'CREATE TRIGGER trg_append_only BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION sigep_append_only()', t
          );
          EXECUTE format('DROP TRIGGER IF EXISTS trg_append_only_truncate ON %I', t);
          EXECUTE format(
            'CREATE TRIGGER trg_append_only_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION sigep_append_only_truncate()', t
          );
        END LOOP;
      END $$;

      -- =========================================================
      -- Resultado de votação: imutável, exceto transição de empate -> desempate
      -- =========================================================
      CREATE OR REPLACE FUNCTION sigep_proteger_resultado() RETURNS trigger AS $$
      BEGIN
        IF TG_OP = 'DELETE' OR TG_OP = 'TRUNCATE' THEN
          RAISE EXCEPTION 'Resultados de votação não podem ser excluídos' USING ERRCODE = '55000';
        END IF;
        IF TG_OP = 'UPDATE' THEN
          IF OLD.resultado = 'empate'
             AND OLD.desempate_voto IS NULL
             AND NEW.resultado IN ('aprovada','rejeitada')
             AND NEW.desempate_voto IN ('sim','nao')
             AND NEW.desempate_por IS NOT NULL
             AND NEW.votacao_id = OLD.votacao_id
             AND NEW.sim = OLD.sim AND NEW.nao = OLD.nao AND NEW.abstencao = OLD.abstencao
             AND NEW.ausentes = OLD.ausentes AND NEW.impedidos = OLD.impedidos
             AND NEW.total_votos = OLD.total_votos AND NEW.total_aptos = OLD.total_aptos
             AND NEW.total_membros = OLD.total_membros
             AND NEW.quorum_exigido = OLD.quorum_exigido AND NEW.quorum_presente = OLD.quorum_presente
             AND NEW.hash = OLD.hash
          THEN
            RETURN NEW;
          END IF;
          RAISE EXCEPTION 'Resultado de votação imutável: apenas o procedimento de desempate pode alterá-lo'
            USING ERRCODE = '55000';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS trg_proteger_resultado ON votacao_resultados;
      CREATE TRIGGER trg_proteger_resultado
        BEFORE UPDATE OR DELETE ON votacao_resultados
        FOR EACH ROW EXECUTE FUNCTION sigep_proteger_resultado();
      DROP TRIGGER IF EXISTS trg_proteger_resultado_truncate ON votacao_resultados;
      CREATE TRIGGER trg_proteger_resultado_truncate
        BEFORE TRUNCATE ON votacao_resultados
        FOR EACH STATEMENT EXECUTE FUNCTION sigep_proteger_resultado();

      -- =========================================================
      -- Integridade da trilha de auditoria: impede exclusão física
      -- =========================================================
      DROP TRIGGER IF EXISTS trg_auditoria_sem_delete ON auditoria;
      CREATE TRIGGER trg_auditoria_sem_delete
        BEFORE DELETE ON auditoria FOR EACH ROW EXECUTE FUNCTION sigep_append_only();
      DROP TRIGGER IF EXISTS trg_auditoria_sem_truncate ON auditoria;
      CREATE TRIGGER trg_auditoria_sem_truncate
        BEFORE TRUNCATE ON auditoria FOR EACH STATEMENT EXECUTE FUNCTION sigep_append_only_truncate();
    `);
  },
  down: async ({ context: queryInterface }) => {
    await queryInterface.sequelize.query(`
      DROP TRIGGER IF EXISTS trg_proteger_resultado ON votacao_resultados;
      DROP TRIGGER IF EXISTS trg_proteger_resultado_truncate ON votacao_resultados;
      DROP FUNCTION IF EXISTS sigep_proteger_resultado();
      DROP TRIGGER IF EXISTS trg_auditoria_sem_delete ON auditoria;
      DROP TRIGGER IF EXISTS trg_auditoria_sem_truncate ON auditoria;
      DROP FUNCTION IF EXISTS sigep_append_only_truncate();
      DROP FUNCTION IF EXISTS sigep_append_only();
      ALTER TABLE discursos DROP CONSTRAINT IF EXISTS fk_discurso_aparte;
    `);
  },
};
