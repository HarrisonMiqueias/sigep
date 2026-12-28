/**
 * Migration 007 — Remoção da vinculação de aparelhos.
 * O acesso parlamentar passa a usar apenas e-mail e senha; não há mais cadastro,
 * ativação, bloqueio ou vínculo de tablets/dispositivos.
 */
export default {
  name: '007-remover-dispositivos',
  up: async ({ context: queryInterface }) => {
    await queryInterface.sequelize.query(`
      DROP TABLE IF EXISTS dispositivos CASCADE;

      ALTER TABLE sessoes_autenticacao DROP COLUMN IF EXISTS dispositivo_id;
      ALTER TABLE sessao_presencas DROP COLUMN IF EXISTS dispositivo_id;
      ALTER TABLE sessao_presenca_eventos DROP COLUMN IF EXISTS dispositivo_id;
      ALTER TABLE votacao_votos DROP COLUMN IF EXISTS dispositivo_id;

      DELETE FROM permissoes
       WHERE chave IN ('dispositivos.ver', 'dispositivos.gerenciar');
    `);
  },
  down: async ({ context: queryInterface }) => {
    await queryInterface.sequelize.query(`
      CREATE TABLE IF NOT EXISTS dispositivos (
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
      CREATE UNIQUE INDEX IF NOT EXISTS ux_dispositivos_vereador ON dispositivos (vereador_id)
        WHERE vereador_id IS NOT NULL AND excluido_em IS NULL;
      CREATE INDEX IF NOT EXISTS ix_dispositivos_situacao ON dispositivos (situacao) WHERE excluido_em IS NULL;

      ALTER TABLE sessoes_autenticacao
        ADD COLUMN IF NOT EXISTS dispositivo_id uuid REFERENCES dispositivos(id) ON DELETE SET NULL;
      ALTER TABLE sessao_presencas ADD COLUMN IF NOT EXISTS dispositivo_id uuid;
      ALTER TABLE sessao_presenca_eventos ADD COLUMN IF NOT EXISTS dispositivo_id uuid;
      ALTER TABLE votacao_votos ADD COLUMN IF NOT EXISTS dispositivo_id uuid;

      INSERT INTO permissoes (chave, modulo, descricao)
      VALUES
        ('dispositivos.ver', 'dispositivos', 'Consultar tablets e dispositivos'),
        ('dispositivos.gerenciar', 'dispositivos', 'Cadastrar, autorizar, bloquear e desvincular dispositivos')
      ON CONFLICT (chave) DO NOTHING;
    `);
  },
};
