# Subir o HyperStore no Portainer (Swarm + Traefik)

Mesmo esquema do Nexus: o Traefik da VPS (rede `HDSwarmNet`, certificado `letsencryptresolver`) recebe o HTTPS e
manda para a API na porta 3000, que também serve as telas. O banco fica só na rede interna da stack.

## 1. Imagem

A imagem é publicada no GitHub Container Registry quando se cria uma tag de versão:

```bash
git tag v1.0.0
git push origin v1.0.0
```

O GitHub Actions (`.github/workflows/release.yml`) gera `ghcr.io/fellipe-tomasella/hyperstore:1.0.0` e `:latest`.
Acompanhe em GitHub → Actions.

A stack do Swarm não guarda login de registry, então, para o Portainer baixar a imagem **sem cadastrar registry**,
o pacote precisa ser público: GitHub → seu perfil → Packages → `hyperstore` → Package settings →
Change visibility → **Public** (o repositório continua privado). Atenção: a imagem leva o código da API — quem souber
o nome do pacote consegue baixá-la. Se não quiser isso, a alternativa é cadastrar `ghcr.io` em Registries no Portainer.

### Publicar pelo PC (sem GitHub Actions)

Se o Actions não rodar (ex.: conta do GitHub bloqueada por cobrança), a imagem é montada e enviada do PC.
Uma vez só: `docker login ghcr.io -u Fellipe-Tomasella` com um token (classic) com `write:packages`.
Depois, a cada versão (troque `1.4.0`):

```bash
git checkout v1.4.0
docker build --build-arg APP_VERSION=1.4.0 -f docker/Dockerfile -t ghcr.io/fellipe-tomasella/hyperstore:1.4.0 -t ghcr.io/fellipe-tomasella/hyperstore:latest .
docker push ghcr.io/fellipe-tomasella/hyperstore:1.4.0
docker push ghcr.io/fellipe-tomasella/hyperstore:latest
git checkout main
```

## 2. DNS

Aponte o domínio escolhido (ex.: `hyperstore.hyperdynamis.com`) para a VPS, igual ao `rpg.hyperdynamis.com`.

## 3. Stack

1. Copie `deploy/hyperstore-stack.yml` para `deploy/hyperstore-stack.local.yml` (ignorado pelo git) e troque:
   - `TROQUE_DOMINIO` (2 vezes) → o domínio, sem `https://` na regra do Traefik;
   - `TROQUE_SENHA_DO_BANCO` (3 vezes) → uma senha longa (`openssl rand -hex 24`);
   - `TROQUE_SEGREDO_LONGO_ALEATORIO` → `openssl rand -hex 32`;
   - `TROQUE_SEU_NOME`, `TROQUE_SEU_EMAIL`, `TROQUE_SENHA_DO_PAINEL` (mínimo 12 caracteres) → a sua conta do painel de administração;
   - `TROQUE_IP_DA_VPS` → o IP público do servidor (para o domínio próprio das lojas);
   - `CLIENT_IP_HEADER`: deixe se o domínio passa pelo Cloudflare (nuvem laranja); apague se não passa.
2. Portainer → Stacks → Add stack → nome **`hyperstore`** → Web editor → cole → Deploy the stack.
3. Confira `https://SEU_DOMINIO/api/health` → `{"ok":true,"db":true,...}`.
   Na primeira subida a API aplica as migrations sozinha; se falhar, o container não sobe (veja os logs no Portainer).

## 4. Criar a empresa

O sistema começa **sem nenhuma empresa**. Entre em `https://SEU_DOMINIO/admin` com a conta `ADMIN_*`, troque a senha no
ícone de chave e use **Nova empresa** (nome da loja, nome e e-mail da dona). Copie o link que aparece e mande para ela:
é por ele que ela cria a própria senha (vale 7 dias). O nome da loja pode mudar depois, em Configurações.

Para redefinir uma senha esquecida: painel → empresa → **Link para nova senha**.

## 5. Primeiro uso da loja

Entrar no site → Configurações (nome da loja, CNPJ, UF, **fuso horário**) → cadastrar ou importar os produtos com a
contagem real → no celular, Configurações → Instalar no celular.

## Painel de administração (várias empresas)

`https://SEU_DOMINIO/admin`, com a conta `ADMIN_*` da stack (criada sozinha quando ainda não existe nenhuma). Troque a
senha no primeiro acesso, no ícone de chave. Lá você cria empresas, vê o uso, suspende/reativa, manda link de senha e
entra como suporte. Cada empresa tem o próprio banco (`hyperstore_e_…`); o banco `hyperstore` é só o de conexão.

- **Excluir empresa** (para recomeçar do zero ou apagar um teste): painel → empresa → Excluir empresa → digite o nome.
  Apaga dados, fotos, contas e site, sem volta. Os backups já feitos somem sozinhos em 14 dias; as cópias das fotos em
  `/backups/media` ficam até serem apagadas à mão.

- Esqueceu a senha do painel: console do `hyperstore-app` → `bun apps/api/src/scripts/create-admin.ts --reset sim --email "…"`.

## Domínio próprio das lojas

Uma vez só, na stack do **Traefik** da VPS, acrescente ao `command` e atualize:

```yaml
      - "--providers.http.endpoint=http://hyperstore-app:3000/api/traefik"
      - "--providers.http.pollInterval=30s"
```

O Traefik passa a perguntar ao HyperStore quais domínios atender e tira o certificado sozinho. Confira antes:

- o `letsencryptresolver` usa `httpchallenge` ou `tlschallenge`. Com `dnschallenge` (Cloudflare), ele só consegue
  certificado dos **seus** domínios; crie outro resolver com `tlschallenge` e informe em `TRAEFIK_CERT_RESOLVER`;
- as entradas se chamam `web` e `websecure` (senão, `TRAEFIK_HTTP_ENTRYPOINT` e `TRAEFIK_ENTRYPOINT`);
- as portas 80 e 443 da VPS aceitam conexões de qualquer lugar, não só do Cloudflare;
- `SERVER_IP` está preenchido na stack do HyperStore.

Para cada loja: `/admin` → empresa → **Site e domínio** → cadastre o domínio → crie no DNS dele os registros mostrados
(no Cloudflare, nuvem cinza). Em minutos (às vezes horas) fica “No ar”. O IP da VPS fica visível no DNS desses domínios.

## Trocar a instalação de teste (`estoque`) pela `hyperstore`

A stack antiga só tem dados de teste; a nova começa vazia, com volumes e banco próprios.

1. Crie no DNS `hyperstore.hyperdynamis.com`, igual ao `estoque.hyperdynamis.com`.
2. Publique a imagem nova e deixe o pacote `hyperstore` **público** (seção 1): pacote novo nasce privado.
3. Troque `TROQUE_IP_DA_VPS` no `deploy/hyperstore-stack.local.yml` e crie a stack **`hyperstore`** (seção 3).
4. Confira `https://hyperstore.hyperdynamis.com/api/health`, entre em `/admin` e crie a empresa.
5. Quando não precisar mais de nada do teste: Stacks → `estoque` → Delete this stack; depois, em Volumes, apague os
   `estoque_…` (**sem volta**). Apague também o registro `estoque` do DNS.

## Backup

O serviço `hyperstore-backup` faz `pg_dump` de todas as empresas todo dia às 3h (um arquivo por banco, fuso `TZ`) e guarda 14 dias no volume `hyperstore_backups`.
As fotos dos produtos (volume `hyperstore_media`) são copiadas junto para `/backups/media`.

- Backup na hora (ex.: antes de atualizar): console do container `hyperstore_hyperstore-backup…` → `sh /tmp/backup-agora.sh`.
- Os arquivos ficam em `/backups` dentro desse container. **Para valer como backup, copie para fora da VPS**
  (pendência: definir destino — storage de objetos, outro servidor ou o seu computador).
- Restaurar (console do `hyperstore-backup`): `pg_restore --clean --if-exists -d hyperstore /backups/hyperstore-AAAA-MM-DD_HHMM.dump`.
  Pare o `hyperstore-app` antes (Services → escalar para 0) e volte para 1 depois.
- Restaurar uma empresa só: veja o banco dela com `psql -d hyperstore_admin -c "select name, database from companies"` e use
  esse nome no lugar de `hyperstore` no comando acima. Se o banco não existe mais, crie antes: `createdb NOME_DO_BANCO`.
  Servidor novo: restaure `hyperstore`, `hyperstore_admin` e todos os `hyperstore_e_*`.
- Fotos: o volume `hyperstore_media` só é montado para leitura no backup; para restaurar, num container com os dois
  volumes, `cp -rn /backups/media/. /app/media/`.

## Atualizar

1. Backup na hora (acima).
2. Nova tag (`v1.0.1`) → espera o Actions terminar.
3. Portainer → Stacks → `hyperstore` → Editor → troque `:latest` pela tag nova (ou mantenha `:latest`) →
   Update the stack marcando **Re-pull image**. As migrations rodam sozinhas na subida.
