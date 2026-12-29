/**
 * Migration 008 — Etapas automáticas da sessão.
 * Padroniza os tipos base em três etapas (Abertura, Ordem do Dia e Encerramento).
 */
export default {
  name: '008-etapas-automaticas',
  up: async ({ context: queryInterface }) => {
    const etapas = JSON.stringify([
      { chave: 'abertura', nome: 'Abertura' },
      { chave: 'ordem_do_dia', nome: 'Ordem do Dia' },
      { chave: 'encerramento', nome: 'Encerramento' },
    ]);
    await queryInterface.sequelize.query(
      `UPDATE tipos_sessoes
          SET etapas = $1::jsonb, atualizado_em = now()
        WHERE upper(sigla) IN ('SO','SE','SS','SESP') AND excluido_em IS NULL`,
      { bind: [etapas] },
    );
  },
  down: async () => {},
};
