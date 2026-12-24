/**
 * Migration 005 — Mesa Diretora por legislatura.
 */
export default {
  name: '005-mesa-diretora',
  up: async ({ context: queryInterface }) => {
    await queryInterface.sequelize.query(`
      CREATE TABLE mesa_diretora (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        legislatura_id uuid NOT NULL REFERENCES legislaturas(id),
        vereador_id uuid NOT NULL REFERENCES vereadores(id),
        cargo varchar(30) NOT NULL
          CHECK (cargo IN ('presidente','vice_presidente','primeiro_secretario','segundo_secretario','terceiro_secretario')),
        data_inicio date NOT NULL DEFAULT CURRENT_DATE,
        data_fim date,
        observacao text,
        criado_em timestamptz NOT NULL DEFAULT now(),
        atualizado_em timestamptz NOT NULL DEFAULT now(),
        CHECK (data_fim IS NULL OR data_fim >= data_inicio)
      );
      CREATE UNIQUE INDEX ux_mesa_cargo_ativo ON mesa_diretora (legislatura_id, cargo) WHERE data_fim IS NULL;
      CREATE INDEX ix_mesa_legislatura ON mesa_diretora (legislatura_id);
      CREATE INDEX ix_mesa_vereador ON mesa_diretora (vereador_id);
      CREATE TRIGGER trg_atualizado_em BEFORE UPDATE ON mesa_diretora
        FOR EACH ROW EXECUTE FUNCTION sigep_set_atualizado_em();
    `);
  },
  down: async ({ context: queryInterface }) => {
    await queryInterface.sequelize.query('DROP TABLE IF EXISTS mesa_diretora;');
  },
};
