#!/usr/bin/env node
/**
 * CLI de banco do SIGEP.
 * Uso: node src/db/cli.js <migrate|migrate:undo|status|seed|seed:demo|reset|setup>
 */
import env from '../config/env.js';
import sequelize from '../config/database.js';
import { rodarMigrations, desfazerUltima, statusMigrations, resetarSchema } from './migrator.js';

const cmd = process.argv[2] || 'migrate';

async function main() {
  console.log(`[sigep] ambiente=${env.nodeEnv} banco=${env.db.name} host=${env.db.host}`);
  switch (cmd) {
    case 'migrate': {
      const nomes = await rodarMigrations();
      console.log(nomes.length ? `Migrations aplicadas: ${nomes.join(', ')}` : 'Nenhuma migration pendente.');
      break;
    }
    case 'migrate:undo': {
      const nomes = await desfazerUltima();
      console.log(nomes.length ? `Migration desfeita: ${nomes.join(', ')}` : 'Nenhuma migration para desfazer.');
      break;
    }
    case 'status': {
      const st = await statusMigrations();
      console.log('Executadas:', st.executadas.join(', ') || '-');
      console.log('Pendentes :', st.pendentes.join(', ') || '-');
      break;
    }
    case 'seed': {
      const { executarSeedBase } = await import('./seeds/base.js');
      const r = await executarSeedBase();
      console.log('Seed base concluído:', JSON.stringify(r));
      break;
    }
    case 'seed:demo': {
      const { executarSeedDemo } = await import('./seeds/demo.js');
      const r = await executarSeedDemo();
      console.log('Seed demonstrativo concluído:', JSON.stringify(r));
      break;
    }
    case 'reset': {
      await resetarSchema();
      await rodarMigrations();
      console.log('Schema recriado e migrations aplicadas.');
      break;
    }
    case 'setup': {
      // Uso em instalação: migrate + seed base (+ demo opcional com --demo)
      await rodarMigrations();
      const { executarSeedBase } = await import('./seeds/base.js');
      await executarSeedBase();
      if (process.argv.includes('--demo')) {
        const { executarSeedDemo } = await import('./seeds/demo.js');
        await executarSeedDemo();
      }
      console.log('Instalação do banco concluída.');
      break;
    }
    default:
      console.error(`Comando desconhecido: ${cmd}`);
      process.exitCode = 1;
  }
}

main()
  .catch((err) => {
    console.error('[sigep] Erro:', err.message);
    if (err.parent) console.error(err.parent.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await sequelize.close();
  });
