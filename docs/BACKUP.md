# SIGEP — Backup, Restauração e Recuperação de Desastre

## 1. O que é protegido

| Item | Onde fica | Incluído no backup |
|---|---|---|
| Banco PostgreSQL (`DB_NAME`) | Servidor PostgreSQL | Sim — `db.dump` (formato custom `pg_dump`) |
| Arquivos enviados (fotos de vereadores, documentos de matérias) | `STORAGE_DIR/uploads` | Sim — `storage.tar.gz` |
| Configuração e segredos | `/etc/sigep/sigep.env` (produção) ou `backend/.env` | Não — copie separadamente em cofre seguro |
| Código-fonte/versão | Repositório/imagem | Não — mantenha versionado |
| Logs (`STORAGE_DIR/logs`) | Diretório de logs | Opcionalmente (vai junto no `storage.tar.gz` se estiver em `STORAGE_DIR`) |

## 2. Script de backup

`scripts/backup.sh` gera um pacote `.tar.gz` com:

- `db.dump` — dump lógico consistente do PostgreSQL;
- `storage.tar.gz` — conteúdo de `STORAGE_DIR` (quando existir);
- `manifest.txt` — data/hora, host, versão, banco, versão do `pg_dump`, diretório de storage;
- `SHA256SUMS` — hashes para conferência na restauração.

Uso:

```bash
scripts/backup.sh
# opções:
scripts/backup.sh --env /etc/sigep/sigep.env --dir /var/backups/sigep --retencao 30
```

- Lê as variáveis de `backend/.env` ou do arquivo indicado (`--env`, ou `SIGEP_ENV_FILE`): `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` e `STORAGE_DIR`.
- Saída padrão: `backups/sigep-backup-AAAAMMDD-HHMMSS.tar.gz` com permissão `600` (em produção use `--dir /var/backups/sigep`, dono `sigep`, modo `700`).
- **Retenção**: remove pacotes `sigep-backup-*.tar.gz` com mais de `N` dias (`--retencao`, padrão 30; `0` desativa).
- Requer `pg_dump`, `tar`, `sha256sum`.

> O dump é lógico (consistente), seguro para ser restaurado em outra versão menor/igual do PostgreSQL. Para bases muito grandes, agende em janela de baixo uso; em bases pequenas/médias (uso típico de Câmara) o tempo é de segundos.

## 3. Agendamento

### systemd (produção)

Artefatos em `deploy/`:

- `sigep-backup.service` — executa `/opt/sigep/scripts/backup.sh` com `SIGEP_ENV_FILE=/etc/sigep/sigep.env`, `SIGEP_BACKUP_DIR=/var/backups/sigep`, retenção 30 dias, `UMask=0077`.
- `sigep-backup.timer` — diário às 02:30 (`Persistent=true`, atraso aleatório até 10 min).

```bash
sudo cp deploy/sigep-backup.service deploy/sigep-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now sigep-backup.timer
sudo systemctl list-timers 'sigep-backup*'
sudo systemctl start sigep-backup.service    # execução imediata para teste
journalctl -u sigep-backup.service -n 30
ls -la /var/backups/sigep
```

Ajuste o dono de `/var/backups/sigep` para `sigep:sigep` (`chmod 700`) e garanta que o usuário `sigep` consiga ler `STORAGE_DIR` (`/var/lib/sigep/storage`).

### cron (alternativa)

```cron
30 2 * * * /opt/sigep/scripts/backup.sh --env /etc/sigep/sigep.env --dir /var/backups/sigep >> /var/log/sigep/backup.log 2>&1
```

## 4. Cópia externa (3-2-1)

Mantenha cópias fora do servidor (outro disco/NAS/objeto remoto), por exemplo com `rsync` ou `rclone` após o backup:

```bash
rsync -a --delete /var/backups/sigep/ backup@nas.local:/sigep/
```

- Guarde cópias do arquivo de ambiente (`/etc/sigep/sigep.env`) em cofre de segredos separado do backup do banco (contém `PII_KEY` e senhas).
- **Teste a restauração periodicamente** em um banco de homologação — backup não testado não é backup.

## 5. Restauração

> **Atenção**: restaurar o banco **recria o schema `public`** do banco configurado (`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`) e substitui os dados atuais. A restauração do storage move o conteúdo atual para `STORAGE_DIR.pre-restore-<timestamp>` antes de extrair o backup.

1. **Pare o backend** para evitar escritas durante a restauração:
   ```bash
   sudo systemctl stop sigep-backend
   ```
2. **(Recomendado)** Faça um backup do estado atual antes de restaurar:
   ```bash
   sudo -u sigep /opt/sigep/scripts/backup.sh --env /etc/sigep/sigep.env --dir /var/backups/sigep --retencao 0
   ```
3. **Restaure**:
   ```bash
   sudo -u sigep /opt/sigep/scripts/restore.sh /var/backups/sigep/sigep-backup-AAAAMMDD-HHMMSS.tar.gz --env /etc/sigep/sigep.env
   # opções: --db-only | --storage-only | --yes (não interativo) | --manter-servico
   ```
   O script:
   - extrai o pacote e **confere `SHA256SUMS`**;
   - exibe o manifesto e pede confirmação digitando `CONFIRMAR` (ou `--yes`);
   - verifica a conexão com o PostgreSQL;
   - recria o schema `public` e executa `pg_restore --no-owner --no-privileges --single-transaction --exit-on-error`;
   - restaura o `storage.tar.gz` (preservando o storage anterior);
   - printa contagens (`migrations`, `auditoria`, `usuarios`).
4. **Inicie o backend e valide**:
   ```bash
   sudo systemctl start sigep-backend
   /opt/sigep/scripts/healthcheck.sh --env /etc/sigep/sigep.env
   ```
   Valide: login administrativo, telão, portal, tablets (dispositivos ativos continuam válidos se o backup for posterior à ativação), relatório e **verificação de integridade da auditoria** (`/admin/auditoria` → Verificar integridade).
5. Se necessário, remova backups antigos preservados em `STORAGE_DIR.pre-restore-*` após confirmar o sucesso.

### Restaurar em outro servidor (recuperação de desastre)

1. Provisione o servidor conforme [`INSTALACAO.md`](INSTALACAO.md) (Node, PostgreSQL, Nginx, usuário `sigep`, código na versão correspondente).
2. Recupere `/etc/sigep/sigep.env` do cofre de segredos (mesmos `PII_KEY` e `JWT_SECRET` para que CPF e tokens sejam legíveis/válidos; se `PII_KEY` mudar, os CPFs antigos não poderão ser descriptografados).
3. Crie o banco vazio (`CREATE DATABASE sigep OWNER sigep;`).
4. Rode `scripts/restore.sh <pacote> --env /etc/sigep/sigep.env` (o pacote já contém schema, dados, triggers e a tabela `migrations`).
5. Suba o backend, configure Nginx/TLS e valide conforme o passo 4 acima.
6. Reconfigure os tablets apenas se o endereço do servidor mudar (o `deviceId`/segredo permanecem válidos).

## 6. Recuperação de falhas parciais

| Cenário | Procedimento |
|---|---|
| Queda do backend | `systemctl restart sigep-backend`; clientes (telão/portal/tablets/painel) reconectam e ressincronizam o estado pelo PostgreSQL. |
| Queda do PostgreSQL | Inicie o serviço do PostgreSQL; o backend reconecta via pool; verifique `/api/health` e `healthcheck.sh`. |
| Queda de rede dos tablets/telão | Sem ação: refresh/reconexão automáticos e recuperação de estado via API. |
| Corrupção/erro de operação no banco | Restaure o último backup consistente (seção 5) e reaplique apenas o que for possível auditar. |
| Perda de arquivos de upload | Restaure `--storage-only` do último backup; registros de documentos apontam para arquivos em `STORAGE_DIR/uploads`. |
| Disco cheio | `healthcheck.sh` alerta ≥ 95%; libere espaço (logs antigos, backups já copiados) e verifique retenção. |

## 7. Política sugerida

- Backup automático **diário** (02:30) com retenção de **30 dias**.
- Cópia externa diária/semanal (3-2-1).
- Teste de restauração **trimestral** em homologação, registrando data e resultado.
- Antes de qualquer atualização de versão ou migração: backup manual imediato + verificação do pacote.
- Monitorar o sucesso do timer (`systemctl status sigep-backup.timer`, logs do serviço) e alertar em caso de falha.

## 8. Verificação rápida do pacote

```bash
tar -tzf sigep-backup-AAAAMMDD-HHMMSS.tar.gz
# db.dump
# manifest.txt
# SHA256SUMS
# storage.tar.gz

tar -xzf sigep-backup-AAAAMMDD-HHMMSS.tar.gz -O manifest.txt
mkdir -p /tmp/check && tar -xzf sigep-backup-AAAAMMDD-HHMMSS.tar.gz -C /tmp/check
(cd /tmp/check && sha256sum -c SHA256SUMS)
```
