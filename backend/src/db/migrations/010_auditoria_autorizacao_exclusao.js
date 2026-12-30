/** Migration 010 — controle interno para autorizar exclusão de histórico de auditoria. */
export default {
  name: '010-auditoria-autorizacao-exclusao',
  up: async ({ context: queryInterface }) => {
    await queryInterface.sequelize.query(`
      INSERT INTO configuracoes (chave, valor, descricao, atualizado_em)
      VALUES ('auditoria', '{"autorizar_excluir_historico": false}'::jsonb, 'Controles internos de auditoria (sem interface).', now())
      ON CONFLICT (chave) DO NOTHING;
    `);
  },
  down: async () => {},
};
