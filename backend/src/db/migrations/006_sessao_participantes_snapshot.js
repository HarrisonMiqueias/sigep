/**
 * Migration 006 — Snapshot de identificação visual dos participantes da sessão.
 * Preserva nome parlamentar, foto e cor do partido no momento da constituição da sessão,
 * usados pelo telão, portal, listas de presença e votações.
 */
export default {
  name: '006-sessao-participantes-snapshot',
  up: async ({ context: queryInterface }) => {
    await queryInterface.sequelize.query(`
      ALTER TABLE sessao_participantes
        ADD COLUMN IF NOT EXISTS nome_parlamentar varchar(180),
        ADD COLUMN IF NOT EXISTS foto_url text,
        ADD COLUMN IF NOT EXISTS partido_cor varchar(20);

      UPDATE sessao_participantes part
         SET nome_parlamentar = COALESCE(part.nome_parlamentar, v.nome_parlamentar),
             foto_url = COALESCE(part.foto_url, v.foto_url)
        FROM vereadores v
       WHERE v.id = part.vereador_id;

      UPDATE sessao_participantes part
         SET partido_cor = COALESCE(part.partido_cor, p.cor)
        FROM sessoes s
        JOIN vereadores_legislaturas vl ON vl.legislatura_id = s.legislatura_id AND vl.data_fim IS NULL
        JOIN partidos p ON p.id = vl.partido_id
       WHERE s.id = part.sessao_id AND vl.vereador_id = part.vereador_id;
    `);
  },
  down: async ({ context: queryInterface }) => {
    await queryInterface.sequelize.query(`
      ALTER TABLE sessao_participantes
        DROP COLUMN IF EXISTS partido_cor,
        DROP COLUMN IF EXISTS foto_url,
        DROP COLUMN IF EXISTS nome_parlamentar;
    `);
  },
};
