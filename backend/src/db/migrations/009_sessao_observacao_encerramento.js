/** Migration 009 — Observação de encerramento da sessão (exibida no telão). */
export default {
  name: '009-sessao-observacao-encerramento',
  up: async ({ context: queryInterface }) => {
    await queryInterface.sequelize.query(`
      ALTER TABLE sessoes
        ADD COLUMN IF NOT EXISTS encerramento_observacao text;
    `);
  },
  down: async () => {},
};
