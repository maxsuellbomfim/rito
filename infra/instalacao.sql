-- Rito | Apenas para uma instalação NOVA no Supabase. Executar como postgres, em uma única transação.
-- Fonte das migrações: api/migracoes em c83be6920ac4a8c232b8a7c6becea31e11a8a9b1. Sem senhas, sem acesso por PostgREST.
BEGIN;
SET LOCAL statement_timeout = '90s';
CREATE SCHEMA rito;
REVOKE ALL ON SCHEMA rito FROM public, anon, authenticated, service_role;
SET LOCAL search_path = rito, pg_catalog;
CREATE ROLE rito_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
GRANT rito_app TO postgres;
CREATE TABLE schema_migracoes (versao text PRIMARY KEY, aplicado_em timestamptz NOT NULL DEFAULT now());

-- api/migracoes/001_base.sql
-- Rito: contas (escritórios), usuários e sessões.
-- Vários escritórios no mesmo banco. Cada tabela de dados tem conta_id e uma política de Row Level Security que só
-- libera as linhas da conta definida na conexão (app.conta_id). O usuário do banco da aplicação NÃO pode ser
-- superusuário nem dono das tabelas (senão a RLS não vale para ele).

-- conta da conexão atual; dá erro se não houver (melhor falhar do que mostrar dados de outro escritório)
CREATE FUNCTION conta_atual() RETURNS integer LANGUAGE sql STABLE AS
  $$ SELECT current_setting('app.conta_id')::integer $$;

-- ---------- sem RLS: acessadas só pelo módulo de autenticação ----------
CREATE TABLE contas (
  id            serial PRIMARY KEY,
  nome          text NOT NULL,
  ativo         boolean NOT NULL DEFAULT true,
  criado_em     timestamp(0) NOT NULL DEFAULT LOCALTIMESTAMP(0)
);

CREATE TABLE usuarios (
  id            serial PRIMARY KEY,
  conta_id      integer NOT NULL REFERENCES contas(id) ON DELETE CASCADE,
  nome          text NOT NULL,
  email         text NOT NULL,
  senha_hash    text NOT NULL,
  papel         text NOT NULL CHECK (papel IN ('dono', 'advogado', 'secretaria')),
  oab           text,                    -- ex.: "123456/SP" (aparece em documentos e na landing)
  ativo         boolean NOT NULL DEFAULT true,
  criado_em     timestamp(0) NOT NULL DEFAULT LOCALTIMESTAMP(0),
  ultimo_acesso timestamp(0)
);
CREATE UNIQUE INDEX usuarios_email ON usuarios (lower(email));
CREATE INDEX usuarios_conta ON usuarios (conta_id);

CREATE TABLE sessoes (
  id            text PRIMARY KEY,          -- SHA-256 do token do cookie (o token em si não fica no banco)
  usuario_id    integer NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  criado_em     timestamp(0) NOT NULL DEFAULT LOCALTIMESTAMP(0),
  expira_em     timestamp(0) NOT NULL,
  ip            text,
  agente        text
);
CREATE INDEX sessoes_usuario ON sessoes (usuario_id);

-- ---------- ajustes por escritório (com RLS) ----------
-- limites do Radar e outras preferências, em JSON: { "lead_horas_media": 2, ... }
CREATE TABLE ajustes (
  conta_id      integer PRIMARY KEY DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  dados         jsonb NOT NULL DEFAULT '{}',
  atualizado_em timestamp(0) NOT NULL DEFAULT LOCALTIMESTAMP(0)
);
ALTER TABLE ajustes ENABLE ROW LEVEL SECURITY;
ALTER TABLE ajustes FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON ajustes USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());
INSERT INTO schema_migracoes (versao) VALUES ('001_base.sql');

-- api/migracoes/002_escritorio.sql
-- Rito: dados do escritório (clientes, processos, movimentações, prazos, tarefas, leads, documentos pendentes).
-- Toda tabela tem conta_id + RLS. As chaves estrangeiras levam o conta_id junto (conta_id, x_id): assim nenhuma
-- linha consegue apontar para um cliente, processo ou usuário de OUTRO escritório (a FK não passa pela RLS).
-- Requer PostgreSQL 15+ (ON DELETE SET NULL com lista de colunas).

ALTER TABLE usuarios ADD CONSTRAINT usuarios_conta_id UNIQUE (conta_id, id);

-- ---------- clientes ----------
CREATE TABLE clientes (
  id              serial PRIMARY KEY,
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  nome            text NOT NULL,
  tipo_pessoa     text NOT NULL DEFAULT 'PF' CHECK (tipo_pessoa IN ('PF', 'PJ')),
  cpf_cnpj        text,                      -- só dígitos
  telefone        text,
  email           text,
  endereco        text,
  observacoes     text,
  responsavel_id  integer,
  ativo           boolean NOT NULL DEFAULT true,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  atualizado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, cpf_cnpj),
  FOREIGN KEY (conta_id, responsavel_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (responsavel_id)
);
CREATE INDEX clientes_nome ON clientes (conta_id, lower(nome));

-- ---------- processos (monitorados pelo DataJud) ----------
CREATE TABLE processos (
  id                      serial PRIMARY KEY,
  conta_id                integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  numero_cnj              text NOT NULL,         -- formatado: NNNNNNN-DD.AAAA.J.TR.OOOO
  numero_limpo            text NOT NULL,         -- 20 dígitos (como o DataJud usa)
  tribunal                text,                  -- índice do DataJud: tjsp, trt2, trf3, stj...
  segmento                integer NOT NULL,      -- J do número CNJ
  classe                  text,
  assuntos                jsonb NOT NULL DEFAULT '[]',
  orgao_julgador          text,
  grau                    text,
  graus                   jsonb NOT NULL DEFAULT '[]',  -- um registro por grau/instância no DataJud
  data_ajuizamento        date,
  nivel_sigilo            integer,
  responsavel_id          integer,
  anotacoes               text,
  monitorar               boolean NOT NULL DEFAULT true,
  arquivado_em            timestamptz,
  encontrado              boolean,               -- null = ainda não consultado; false = DataJud não achou
  sincronizado_em         timestamptz,
  proxima_sincronizacao   timestamptz NOT NULL DEFAULT now(),
  falhas_seguidas         integer NOT NULL DEFAULT 0,
  ultimo_erro             text,
  datajud_atualizado_em   timestamptz,           -- dataHoraUltimaAtualizacao informada pelo DataJud
  criado_em               timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, numero_limpo),
  FOREIGN KEY (conta_id, responsavel_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (responsavel_id)
);
-- a rotina procura os que já podem ser consultados
CREATE INDEX processos_fila ON processos (proxima_sincronizacao) WHERE monitorar AND arquivado_em IS NULL;

CREATE TABLE processo_clientes (
  conta_id      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  processo_id   integer NOT NULL,
  cliente_id    integer NOT NULL,
  polo          text NOT NULL DEFAULT 'ativo' CHECK (polo IN ('ativo', 'passivo', 'terceiro')),
  PRIMARY KEY (processo_id, cliente_id),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id) ON DELETE CASCADE
);
CREATE INDEX processo_clientes_cliente ON processo_clientes (conta_id, cliente_id);

CREATE TABLE movimentacoes (
  id            serial PRIMARY KEY,
  conta_id      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  processo_id   integer NOT NULL,
  grau          text,
  data_hora     timestamptz NOT NULL,
  codigo        integer,                 -- código da Tabela Processual Unificada (CNJ)
  nome          text NOT NULL,
  complementos  jsonb NOT NULL DEFAULT '[]',
  orgao         text,
  relevante     boolean NOT NULL DEFAULT false,
  impressao     text NOT NULL,           -- sha256 de grau+data_hora+codigo+nome+complementos: nunca entra duas vezes
  vista_em      timestamptz,             -- null = nova (aparece no Radar)
  vista_por     integer,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  UNIQUE (processo_id, impressao),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, vista_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (vista_por)
);
CREATE INDEX movimentacoes_linha ON movimentacoes (conta_id, processo_id, data_hora DESC);
CREATE INDEX movimentacoes_novas ON movimentacoes (conta_id) WHERE vista_em IS NULL;

-- ---------- prazos ----------
CREATE TABLE prazos (
  id               serial PRIMARY KEY,
  conta_id         integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  processo_id      integer,
  cliente_id       integer,
  movimentacao_id  integer,
  descricao        text NOT NULL,
  inicio           date,
  dias             integer CHECK (dias IS NULL OR dias BETWEEN 1 AND 3650),
  dias_uteis       boolean NOT NULL DEFAULT true,
  vencimento       date NOT NULL,
  situacao         text NOT NULL DEFAULT 'aberto' CHECK (situacao IN ('aberto', 'cumprido', 'perdido')),
  responsavel_id   integer,
  cumprido_em      timestamptz,
  cumprido_por     integer,
  criado_por       integer,
  criado_em        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id) ON DELETE SET NULL (cliente_id),
  FOREIGN KEY (conta_id, movimentacao_id) REFERENCES movimentacoes (conta_id, id) ON DELETE SET NULL (movimentacao_id),
  FOREIGN KEY (conta_id, responsavel_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (responsavel_id),
  FOREIGN KEY (conta_id, cumprido_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (cumprido_por),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX prazos_radar ON prazos (conta_id, situacao, vencimento);
CREATE INDEX prazos_processo ON prazos (conta_id, processo_id);

-- cada adiamento fica registrado, com o motivo e quem fez
CREATE TABLE prazos_historico (
  id                 serial PRIMARY KEY,
  conta_id           integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  prazo_id           integer NOT NULL,
  vencimento_antes   date NOT NULL,
  vencimento_depois  date NOT NULL,
  motivo             text NOT NULL,
  usuario_id         integer,
  em                 timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (conta_id, prazo_id) REFERENCES prazos (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (usuario_id)
);

-- ---------- tarefas ----------
CREATE TABLE tarefas (
  id              serial PRIMARY KEY,
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  titulo          text NOT NULL,
  descricao       text,
  vencimento      date,
  responsavel_id  integer,
  cliente_id      integer,
  processo_id     integer,
  situacao        text NOT NULL DEFAULT 'aberta' CHECK (situacao IN ('aberta', 'concluida', 'cancelada')),
  concluida_em    timestamptz,
  criado_por      integer,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, responsavel_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (responsavel_id),
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id) ON DELETE SET NULL (cliente_id),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE SET NULL (processo_id),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX tarefas_radar ON tarefas (conta_id, situacao, vencimento);

-- ---------- leads (formulário da landing, WhatsApp, indicação) ----------
CREATE TABLE leads (
  id                  serial PRIMARY KEY,
  conta_id            integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  nome                text,
  telefone            text,
  email               text,
  mensagem            text,
  origem              text NOT NULL DEFAULT 'site' CHECK (origem IN ('site', 'whatsapp', 'indicacao', 'outro')),
  wa_contato_id       integer,               -- contato do WhatsApp (quando o módulo de conversas estiver ligado)
  responsavel_id      integer,
  situacao            text NOT NULL DEFAULT 'novo' CHECK (situacao IN ('novo', 'em_atendimento', 'virou_cliente', 'arquivado')),
  ultima_entrada_em   timestamptz NOT NULL DEFAULT now(),  -- última mensagem DO lead
  ultima_resposta_em  timestamptz,                         -- última resposta da equipe
  cliente_id          integer,
  criado_em           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, responsavel_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (responsavel_id),
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id) ON DELETE SET NULL (cliente_id)
);
CREATE INDEX leads_radar ON leads (conta_id, situacao, ultima_entrada_em);

-- ---------- documentos pedidos ao cliente ----------
CREATE TABLE documentos_pendentes (
  id              serial PRIMARY KEY,
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  cliente_id      integer NOT NULL,
  processo_id     integer,
  prazo_id        integer,
  descricao       text NOT NULL,           -- "RG", "comprovante de residência"...
  pedido_em       timestamptz NOT NULL DEFAULT now(),
  ate             date,
  situacao        text NOT NULL DEFAULT 'pendente' CHECK (situacao IN ('pendente', 'recebido', 'cancelado')),
  recebido_em     timestamptz,
  cobrado_em      timestamptz,
  vezes_cobrado   integer NOT NULL DEFAULT 0,
  criado_por      integer,
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE SET NULL (processo_id),
  FOREIGN KEY (conta_id, prazo_id) REFERENCES prazos (conta_id, id) ON DELETE SET NULL (prazo_id),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX documentos_pendentes_radar ON documentos_pendentes (conta_id, situacao, ate);

-- ---------- isolamento por escritório em todas as tabelas acima ----------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['clientes', 'processos', 'processo_clientes', 'movimentacoes', 'prazos', 'prazos_historico',
                           'tarefas', 'leads', 'documentos_pendentes'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
  END LOOP;
END $$;
INSERT INTO schema_migracoes (versao) VALUES ('002_escritorio.sql');

-- api/migracoes/003_intimacoes.sql
-- Rito: intimações do DJEN (Diário de Justiça Eletrônico Nacional, CNJ).
-- Duas fontes de consulta: as OABs da equipe (pega intimação até de processo que ainda não está no Rito) e o número de
-- cada processo monitorado (o DJEN publica no dia; o DataJud pode levar semanas para ter um processo novo).
-- O texto é publicação oficial e pública, mas traz nomes de partes: fica só no escritório (RLS) e a secretaria não lê.

CREATE TABLE oabs_monitoradas (
  id                    serial PRIMARY KEY,
  conta_id              integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  usuario_id            integer,               -- advogado(a) da equipe dono(a) da inscrição
  numero                text NOT NULL,         -- só dígitos, sem zeros à esquerda
  uf                    text NOT NULL CHECK (uf ~ '^[A-Z]{2}$'),
  ativo                 boolean NOT NULL DEFAULT true,
  ultima_data           date,                  -- última data de disponibilização já consultada por completo
  consultado_em         timestamptz,
  proxima_consulta      timestamptz NOT NULL DEFAULT now(),
  falhas_seguidas       integer NOT NULL DEFAULT 0,
  ultimo_erro           text,
  criado_em             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, numero, uf),
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (usuario_id)
);

-- consulta do DJEN por número de processo (independe do DataJud)
ALTER TABLE processos
  ADD COLUMN djen_consultado_em timestamptz,
  ADD COLUMN djen_proxima timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN djen_ultima_data date,
  ADD COLUMN djen_erro text;

CREATE TABLE intimacoes (
  id                    serial PRIMARY KEY,
  conta_id              integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  djen_id               bigint NOT NULL,       -- id da comunicação no DJEN
  hash                  text,
  numero_comunicacao    bigint,
  processo_id           integer,               -- ligado quando o número está cadastrado no escritório
  oab_id                integer,               -- por qual OAB chegou (null = pela consulta do processo)
  numero_limpo          text NOT NULL,         -- 20 dígitos
  numero_cnj            text,
  sigla_tribunal        text,
  tipo_comunicacao      text,                  -- Intimação, Citação, Lista de distribuição...
  tipo_documento        text,                  -- Decisão, Despacho, Sentença, Notificação...
  nome_orgao            text,
  nome_classe           text,
  meio                  text,
  data_disponibilizacao date NOT NULL,
  data_publicacao       date,                  -- 1º dia útil seguinte à disponibilização (Lei 11.419/2006, art. 4º, § 3º)
  texto                 text,
  link                  text,
  destinatarios         jsonb NOT NULL DEFAULT '[]',   -- [{ nome, polo }]
  advogados             jsonb NOT NULL DEFAULT '[]',   -- [{ nome, numero_oab, uf_oab }]
  cancelada             boolean NOT NULL DEFAULT false,
  lida_em               timestamptz,           -- null = nova (aparece no Radar)
  lida_por              integer,
  criado_em             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, djen_id),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE SET NULL (processo_id),
  FOREIGN KEY (conta_id, oab_id) REFERENCES oabs_monitoradas (conta_id, id) ON DELETE SET NULL (oab_id),
  FOREIGN KEY (conta_id, lida_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (lida_por)
);
CREATE INDEX intimacoes_novas ON intimacoes (conta_id) WHERE lida_em IS NULL;
CREATE INDEX intimacoes_processo ON intimacoes (conta_id, numero_limpo, data_disponibilizacao DESC);

-- prazo criado a partir de uma intimação
ALTER TABLE prazos ADD COLUMN intimacao_id integer,
  ADD FOREIGN KEY (conta_id, intimacao_id) REFERENCES intimacoes (conta_id, id) ON DELETE SET NULL (intimacao_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['oabs_monitoradas', 'intimacoes'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
  END LOOP;
END $$;
INSERT INTO schema_migracoes (versao) VALUES ('003_intimacoes.sql');

-- api/migracoes/004_whatsapp.sql
-- WhatsApp do escritório: conexão (login por QR), conversas, mensagens e o consentimento do cliente.
-- A IA só atende CLIENTE cadastrado que autorizou (whatsapp_autorizado) e só para informar o andamento dos próprios
-- processos. Número desconhecido vira lead e recebe só uma mensagem fixa (Provimento OAB 205/2021).

ALTER TABLE clientes
  ADD COLUMN whatsapp_autorizado boolean NOT NULL DEFAULT false,  -- LGPD: cliente aceitou receber pelo WhatsApp
  ADD COLUMN whatsapp_autorizado_em timestamptz;

-- uma conexão por escritório
CREATE TABLE wa_conexoes (
  conta_id        integer PRIMARY KEY DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  provedor        text NOT NULL DEFAULT 'simulador' CHECK (provedor IN ('simulador', 'qr')),
  situacao        text NOT NULL DEFAULT 'desconectado' CHECK (situacao IN ('desconectado', 'aguardando_qr', 'conectando', 'conectado')),
  numero          text,
  nome            text,
  conectado_em    timestamptz,
  ultimo_erro     text,
  ia_ligada       boolean NOT NULL DEFAULT true,   -- responder clientes automaticamente
  atualizado_em   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE wa_conversas (
  id                     serial PRIMARY KEY,
  conta_id               integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  jid                    text NOT NULL,      -- endereço do WhatsApp (5511...@s.whatsapp.net ou ...@lid)
  numero                 text,               -- só dígitos, quando o WhatsApp informa
  nome                   text,               -- nome que a pessoa usa no WhatsApp
  cliente_id             integer,
  lead_id                integer,
  ia_pausada             boolean NOT NULL DEFAULT false,  -- equipe assumiu a conversa
  aguardando_equipe_desde timestamptz,       -- pediu atendente / a IA não soube responder: entra no Radar
  ultima_entrada_em      timestamptz,
  ultima_saida_em        timestamptz,
  aviso_lead_em          timestamptz,        -- última mensagem fixa enviada a número desconhecido
  criado_em              timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, jid),
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id) ON DELETE SET NULL (cliente_id),
  FOREIGN KEY (conta_id, lead_id) REFERENCES leads (conta_id, id) ON DELETE SET NULL (lead_id)
);
CREATE INDEX wa_conversas_radar ON wa_conversas (conta_id) WHERE aguardando_equipe_desde IS NOT NULL;

CREATE TABLE wa_mensagens (
  id            serial PRIMARY KEY,
  conta_id      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  conversa_id   integer NOT NULL,
  direcao       text NOT NULL CHECK (direcao IN ('entrada', 'saida')),
  autor         text NOT NULL CHECK (autor IN ('contato', 'ia', 'modelo', 'equipe', 'sistema')),
  usuario_id    integer,                     -- quem da equipe enviou
  texto         text NOT NULL,
  wa_id         text,                        -- id da mensagem no WhatsApp (evita gravar duas vezes)
  erro          text,                        -- falha no envio
  criado_em     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, conversa_id) REFERENCES wa_conversas (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (usuario_id)
);
CREATE UNIQUE INDEX wa_mensagens_wa_id ON wa_mensagens (conta_id, wa_id) WHERE wa_id IS NOT NULL;
CREATE INDEX wa_mensagens_conversa ON wa_mensagens (conta_id, conversa_id, id);

ALTER TABLE leads ADD FOREIGN KEY (conta_id, wa_contato_id) REFERENCES wa_conversas (conta_id, id) ON DELETE SET NULL (wa_contato_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wa_conexoes', 'wa_conversas', 'wa_mensagens'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
  END LOOP;
END $$;
INSERT INTO schema_migracoes (versao) VALUES ('004_whatsapp.sql');

-- api/migracoes/005_intimacoes_repetidas.sql
-- Intimações repetidas do DJEN (visto ao vivo em 06/12/2026, num processo do TJPI):
--   • a mesma decisão sai uma vez para cada parte/advogado, no mesmo dia, com ids diferentes e texto idêntico;
--   • a mesma decisão é republicada semanas depois, com o mesmo texto.
-- Agora cada texto de cada processo vira UMA intimação: a publicação mais recente (é a que conta para o prazo).
-- As outras ficam como cópias (principal_id), lidas e fora do Radar e das listas.

ALTER TABLE intimacoes
  ADD COLUMN chave_texto text,      -- md5(número do processo + texto normalizado)
  ADD COLUMN principal_id integer,  -- preenchido = cópia de outra intimação
  ADD FOREIGN KEY (conta_id, principal_id) REFERENCES intimacoes (conta_id, id) ON DELETE SET NULL (principal_id);
CREATE INDEX intimacoes_chave ON intimacoes (conta_id, chave_texto);
CREATE INDEX intimacoes_copias ON intimacoes (conta_id, principal_id) WHERE principal_id IS NOT NULL;

CREATE FUNCTION chave_intimacao(numero text, texto text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT md5(coalesce(numero, '') || '|' || btrim(regexp_replace(lower(coalesce(texto, '')), '\s+', ' ', 'g')))
$$;

-- Reagrupa as intimações com estas chaves. Roda com os direitos de quem chama: a RLS limita ao escritório atual.
CREATE FUNCTION agrupar_intimacoes(chaves text[]) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  -- principal = publicação mais recente do mesmo texto (empate: o maior id)
  WITH g AS (
    SELECT id, first_value(id) OVER (PARTITION BY conta_id, chave_texto ORDER BY data_disponibilizacao DESC, id DESC) AS principal
    FROM intimacoes WHERE chave_texto = ANY(chaves) AND NOT cancelada
  )
  UPDATE intimacoes i SET principal_id = NULLIF(g.principal, g.id)
  FROM g WHERE i.id = g.id AND i.principal_id IS DISTINCT FROM NULLIF(g.principal, g.id);

  -- cópia do MESMO dia que alguém da equipe já leu (outra parte/advogado) = a principal também já foi vista
  UPDATE intimacoes p SET lida_em = x.lida_em, lida_por = x.lida_por
  FROM (SELECT DISTINCT ON (c.principal_id) c.principal_id, c.lida_em, c.lida_por
        FROM intimacoes c JOIN intimacoes pr ON pr.id = c.principal_id
        WHERE c.chave_texto = ANY(chaves) AND c.lida_por IS NOT NULL AND c.data_disponibilizacao = pr.data_disponibilizacao
        ORDER BY c.principal_id, c.lida_em) x
  WHERE p.id = x.principal_id AND p.lida_em IS NULL;

  -- cópias nunca contam como novas
  UPDATE intimacoes SET lida_em = now() WHERE chave_texto = ANY(chaves) AND principal_id IS NOT NULL AND lida_em IS NULL;
END $$;

-- o que já está gravado
UPDATE intimacoes SET chave_texto = chave_intimacao(numero_limpo, texto);
SELECT agrupar_intimacoes(array_agg(DISTINCT chave_texto)) FROM intimacoes;
INSERT INTO schema_migracoes (versao) VALUES ('005_intimacoes_repetidas.sql');

-- api/migracoes/006_whatsapp_secretaria.sql
-- WhatsApp como secretária do escritório:
--   • consulta de processo pelo cliente: o escritório escolhe se TODOS os clientes podem, NENHUM ou só ALGUNS
--     (o advogado libera processo por processo, no vínculo processo ↔ cliente);
--   • agenda de atendimentos e audiências, com confirmação e instruções enviadas antes, por uma fila com horário
--     permitido e pausa entre mensagens (para o número não ser bloqueado).

-- configuração do WhatsApp do escritório (o padrão fica no código: src/secretaria.js)
ALTER TABLE wa_conexoes ADD COLUMN config jsonb NOT NULL DEFAULT '{}';

-- o advogado liga o processo ao cliente e escolhe se o cliente pode consultá-lo pelo WhatsApp (modo "alguns")
ALTER TABLE processo_clientes ADD COLUMN whatsapp_consulta boolean NOT NULL DEFAULT false;

-- a equipe respondeu: o assistente fica quieto nesta conversa até esta hora (como uma secretária que deixa o
-- advogado falar). Lembretes de agenda continuam valendo (1/2/SAIR).
ALTER TABLE wa_conversas ADD COLUMN pausado_ate timestamptz;

CREATE TABLE compromissos (
  id              serial PRIMARY KEY,
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  tipo            text NOT NULL CHECK (tipo IN ('atendimento', 'audiencia', 'pericia', 'outro')),
  titulo          text,
  cliente_id      integer,
  processo_id     integer,
  responsavel_id  integer,
  inicio          timestamptz NOT NULL,
  modalidade      text NOT NULL DEFAULT 'presencial' CHECK (modalidade IN ('presencial', 'online', 'telefone')),
  local           text,                   -- endereço (presencial) ou link (online)
  observacoes     text,                   -- interno: não vai para o cliente
  instrucoes      text,                   -- extra para o cliente (ex.: "leve a carteira de trabalho")
  situacao        text NOT NULL DEFAULT 'agendado' CHECK (situacao IN ('agendado', 'confirmado', 'remarcar', 'cancelado', 'realizado')),
  confirmado_em   timestamptz,
  remarcar_em     timestamptz,            -- cliente pediu para remarcar: entra no Radar
  criado_por      integer,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  atualizado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE SET NULL (processo_id),
  FOREIGN KEY (conta_id, responsavel_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (responsavel_id),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX compromissos_agenda ON compromissos (conta_id, inicio) WHERE situacao IN ('agendado', 'confirmado');

-- fila de mensagens automáticas
CREATE TABLE wa_fila (
  id              serial PRIMARY KEY,
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  tipo            text NOT NULL CHECK (tipo IN ('confirmacao', 'instrucoes', 'resposta')),
  cliente_id      integer,
  compromisso_id  integer,
  jid             text NOT NULL,
  texto           text NOT NULL,
  situacao        text NOT NULL DEFAULT 'pendente' CHECK (situacao IN ('pendente', 'enviada', 'cancelada', 'erro')),
  tentativas      integer NOT NULL DEFAULT 0,
  erro            text,
  mensagem_id     integer,                -- a mensagem gravada na conversa, depois de enviada
  criado_em       timestamptz NOT NULL DEFAULT now(),
  enviada_em      timestamptz,
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, compromisso_id) REFERENCES compromissos (conta_id, id) ON DELETE CASCADE
);
-- um lembrete de cada tipo por compromisso (cancelado não conta: pode reenviar)
CREATE UNIQUE INDEX wa_fila_um_por_compromisso ON wa_fila (conta_id, compromisso_id, tipo) WHERE compromisso_id IS NOT NULL AND situacao <> 'cancelada';
CREATE INDEX wa_fila_pendentes ON wa_fila (conta_id, id) WHERE situacao = 'pendente';

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['compromissos', 'wa_fila'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
  END LOOP;
END $$;
INSERT INTO schema_migracoes (versao) VALUES ('006_whatsapp_secretaria.sql');

-- api/migracoes/007_ia_provedores.sql
-- IA do assistente escolhida por escritório: Ollama (local, padrão), Claude API, ChatGPT API, Gemini API ou nenhuma.
-- { provedor, modelo, chave_cifrada (AES-256-GCM, src/segredos.js), chave_fim (4 últimos), aceite_nuvem, aceite_em, aceite_por }
ALTER TABLE wa_conexoes ADD COLUMN ia jsonb NOT NULL DEFAULT '{}';
INSERT INTO schema_migracoes (versao) VALUES ('007_ia_provedores.sql');

-- api/migracoes/008_equipe_acessos.sql
-- Vários advogados e estagiários: quem vê quais processos.
--   • papel novo: estagiario (vê o conteúdo jurídico só dos processos liberados; não pratica atos de advogado);
--   • cada advogado/estagiário vê TODOS os processos ou só os SELECIONADOS pelo responsável do escritório;
--   • um advogado pode compartilhar um processo com outro advogado (os dois passam a ver).
-- A regra fica no banco (RLS): processo que a pessoa não pode ver some de toda consulta, e com ele as movimentações,
-- intimações, prazos, documentos e compromissos ligados a ele. Rotinas em segundo plano (sem usuário) veem tudo.

ALTER TABLE usuarios DROP CONSTRAINT IF EXISTS usuarios_papel_check;
ALTER TABLE usuarios ADD CONSTRAINT usuarios_papel_check CHECK (papel IN ('dono', 'advogado', 'estagiario', 'secretaria'));
ALTER TABLE usuarios ADD COLUMN acesso_processos text NOT NULL DEFAULT 'todos' CHECK (acesso_processos IN ('todos', 'selecionados'));

CREATE TABLE processo_acessos (
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  processo_id     integer NOT NULL,
  usuario_id      integer NOT NULL,
  origem          text NOT NULL CHECK (origem IN ('selecao', 'compartilhado')), -- liberado pelo responsável · compartilhado por um advogado
  concedido_por   integer,
  mensagem        text,                    -- recado de quem compartilhou
  visto_em        timestamptz,             -- compartilhado e ainda não aberto: aparece no Radar de quem recebeu
  criado_em       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (processo_id, usuario_id),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, concedido_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (concedido_por)
);
CREATE INDEX processo_acessos_usuario ON processo_acessos (conta_id, usuario_id);

ALTER TABLE processo_acessos ENABLE ROW LEVEL SECURITY;
ALTER TABLE processo_acessos FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON processo_acessos USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());

-- usuário da requisição (vazio = rotina do servidor) e se ele vê todos os processos
CREATE FUNCTION usuario_atual() RETURNS integer LANGUAGE sql STABLE AS
  $$ SELECT NULLIF(current_setting('app.usuario_id', true), '')::integer $$;
CREATE FUNCTION ve_todos_processos() RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT usuario_atual() IS NULL OR coalesce(current_setting('app.ve_todos', true), '') = 'on' $$;

-- processos: visível se vê todos, se é o responsável ou se foi liberado/compartilhado
DROP POLICY isolamento ON processos;
CREATE POLICY isolamento ON processos
  USING (conta_id = conta_atual() AND (ve_todos_processos() OR responsavel_id = usuario_atual()
    OR EXISTS (SELECT 1 FROM processo_acessos a WHERE a.processo_id = processos.id AND a.usuario_id = usuario_atual())))
  WITH CHECK (conta_id = conta_atual());

-- o que pende de um processo segue a visibilidade dele (a subconsulta em processos já aplica a regra acima)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['movimentacoes', 'processo_clientes'] LOOP
    EXECUTE format('DROP POLICY isolamento ON %I', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual() AND EXISTS (SELECT 1 FROM processos p WHERE p.id = %I.processo_id)) WITH CHECK (conta_id = conta_atual())', t, t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['prazos', 'documentos_pendentes', 'compromissos', 'tarefas'] LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = t AND column_name = 'processo_id') THEN
      EXECUTE format('DROP POLICY isolamento ON %I', t);
      EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual() AND (processo_id IS NULL OR EXISTS (SELECT 1 FROM processos p WHERE p.id = %I.processo_id))) WITH CHECK (conta_id = conta_atual())', t, t);
    END IF;
  END LOOP;
END $$;

-- intimação sem processo cadastrado (veio pela OAB): só quem vê tudo ou o dono da OAB
DROP POLICY isolamento ON intimacoes;
CREATE POLICY isolamento ON intimacoes
  USING (conta_id = conta_atual() AND (
    (processo_id IS NOT NULL AND EXISTS (SELECT 1 FROM processos p WHERE p.id = intimacoes.processo_id))
    OR (processo_id IS NULL AND (ve_todos_processos() OR EXISTS (SELECT 1 FROM oabs_monitoradas o WHERE o.id = intimacoes.oab_id AND o.usuario_id = usuario_atual())))))
  WITH CHECK (conta_id = conta_atual());
INSERT INTO schema_migracoes (versao) VALUES ('008_equipe_acessos.sql');

-- api/migracoes/009_integracao_painel.sql
-- Integração servidor-a-servidor com o painel do escritório (WhatsApp conectado no painel; o Rito decide as respostas).
--   • integracoes: chaves de integração por escritório (só o hash fica guardado; a chave aparece uma vez ao criar).
--     Sem RLS, como sessoes: é consultada antes de saber de qual escritório é a chamada.
--   • wa_saida: mensagens que o painel precisa enviar (respostas, lembretes e o que a equipe escreveu pelo Rito).

CREATE TABLE integracoes (
  id            serial PRIMARY KEY,
  conta_id      integer NOT NULL REFERENCES contas(id) ON DELETE CASCADE,
  nome          text NOT NULL,
  hash          text NOT NULL,              -- SHA-256 do segredo
  fim           text NOT NULL,              -- 4 últimos caracteres, para reconhecer na tela
  criado_por    integer REFERENCES usuarios(id) ON DELETE SET NULL,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  ultimo_uso    timestamptz,
  revogada_em   timestamptz
);
CREATE INDEX integracoes_conta ON integracoes (conta_id);

CREATE TABLE wa_saida (
  id            serial PRIMARY KEY,
  conta_id      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  jid           text NOT NULL,
  texto         text NOT NULL,
  mensagem_id   integer,                    -- a mensagem na conversa do Rito
  situacao      text NOT NULL DEFAULT 'pendente' CHECK (situacao IN ('pendente', 'enviada', 'erro')),
  entregue_em   timestamptz,                -- quando o painel pegou (se não confirmar em 2 min, volta para a fila)
  enviada_em    timestamptz,
  wa_id         text,
  erro          text,
  tentativas    integer NOT NULL DEFAULT 0,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, mensagem_id) REFERENCES wa_mensagens (conta_id, id) ON DELETE SET NULL (mensagem_id)
);
CREATE INDEX wa_saida_pendentes ON wa_saida (conta_id, id) WHERE situacao = 'pendente';
ALTER TABLE wa_saida ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa_saida FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON wa_saida USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());

ALTER TABLE wa_conexoes DROP CONSTRAINT IF EXISTS wa_conexoes_provedor_check;
ALTER TABLE wa_conexoes ADD CONSTRAINT wa_conexoes_provedor_check CHECK (provedor IN ('simulador', 'qr', 'painel'));
INSERT INTO schema_migracoes (versao) VALUES ('009_integracao_painel.sql');

-- api/migracoes/010_api_completa.sql
-- O que faltava para a API do Rito ficar no nível de uma API jurídica comercial (referência: Escavador), usando só
-- fontes gratuitas e oficiais (DataJud e DJEN):
--   • capa do processo mais completa (códigos CNJ, sistema, formato);
--   • registro das consultas avulsas ao DJEN (quem consultou o quê, quando);
--   • monitoramento do nome de um CLIENTE no DJEN (avisa quando aparece num processo que o escritório não tem);
--   • webhooks assinados (avisos para outros sistemas);
--   • tokens de API pessoais (usar a API de outro sistema, servidor a servidor).

ALTER TABLE processos
  ADD COLUMN classe_codigo integer,
  ADD COLUMN sistema text,
  ADD COLUMN formato text;

-- consultas avulsas ao DJEN: ficam registradas (finalidade e responsabilidade, LGPD)
CREATE TABLE consultas_registro (
  id            serial PRIMARY KEY,
  conta_id      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  usuario_id    integer,
  tipo          text NOT NULL CHECK (tipo IN ('oab', 'parte', 'processo')),
  termo         text NOT NULL,
  periodo_de    date,
  periodo_ate   date,
  resultados    integer,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (usuario_id)
);
CREATE INDEX consultas_registro_conta ON consultas_registro (conta_id, criado_em DESC);

-- nome de cliente monitorado no DJEN ("novos processos do envolvido")
CREATE TABLE termos_monitorados (
  id                serial PRIMARY KEY,
  conta_id          integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  cliente_id        integer NOT NULL,      -- só nome de cliente do escritório (finalidade: proteger o cliente)
  termo             text NOT NULL,         -- nome exatamente como sai nas publicações
  ativo             boolean NOT NULL DEFAULT true,
  ultima_data       date,                  -- até quando já foi consultado
  proxima_consulta  timestamptz NOT NULL DEFAULT now(),
  consultado_em     timestamptz,
  falhas_seguidas   integer NOT NULL DEFAULT 0,
  ultimo_erro       text,
  criado_por        integer,
  criado_em         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, cliente_id, termo),
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);

-- onde o nome apareceu: um registro por processo (sem guardar o texto da publicação)
CREATE TABLE termo_aparicoes (
  id                serial PRIMARY KEY,
  conta_id          integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  termo_id          integer NOT NULL,
  numero_limpo      text NOT NULL,
  numero_cnj        text,
  sigla_tribunal    text,
  polo              text,                  -- A (ativo) / P (passivo), como o DJEN informa
  primeira_data     date NOT NULL,
  ultima_data       date NOT NULL,
  publicacoes       integer NOT NULL DEFAULT 1,
  tipo_documento    text,
  processo_id       integer,               -- preenchido quando o processo já está (ou passa a estar) cadastrado
  vista_em          timestamptz,           -- null = nova (aparece no Radar, se o processo não está cadastrado)
  criado_em         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, termo_id, numero_limpo),
  FOREIGN KEY (conta_id, termo_id) REFERENCES termos_monitorados (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE SET NULL (processo_id)
);

-- webhooks: o escritório recebe avisos em outro sistema (assinatura HMAC-SHA256 com segredo próprio)
CREATE TABLE webhooks (
  id              serial PRIMARY KEY,
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  url             text NOT NULL,
  eventos         text[] NOT NULL,
  segredo_cifrado text NOT NULL,           -- src/segredos.js
  ativo           boolean NOT NULL DEFAULT true,
  falhas_seguidas integer NOT NULL DEFAULT 0,
  ultimo_erro     text,
  criado_por      integer,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE TABLE webhook_entregas (
  id                serial PRIMARY KEY,
  conta_id          integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  webhook_id        integer NOT NULL,
  evento            text NOT NULL,
  dados             jsonb NOT NULL,
  situacao          text NOT NULL DEFAULT 'pendente' CHECK (situacao IN ('pendente', 'entregue', 'erro')),
  tentativas        integer NOT NULL DEFAULT 0,
  proxima_tentativa timestamptz NOT NULL DEFAULT now(),
  resposta_status   integer,
  erro              text,
  entregue_em       timestamptz,
  criado_em         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, webhook_id) REFERENCES webhooks (conta_id, id) ON DELETE CASCADE
);
CREATE INDEX webhook_entregas_fila ON webhook_entregas (proxima_tentativa) WHERE situacao = 'pendente';

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['consultas_registro', 'termos_monitorados', 'termo_aparicoes', 'webhooks', 'webhook_entregas'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
  END LOOP;
END $$;

-- tokens de API pessoais: agem como o usuário (com o papel e os processos dele). Sem RLS, como sessoes: é consultada
-- antes de saber quem é. Só o hash fica guardado.
CREATE TABLE tokens_api (
  id            serial PRIMARY KEY,
  conta_id      integer NOT NULL REFERENCES contas(id) ON DELETE CASCADE,
  usuario_id    integer NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  nome          text NOT NULL,
  hash          text NOT NULL,
  fim           text NOT NULL,
  escopo        text NOT NULL DEFAULT 'leitura' CHECK (escopo IN ('leitura', 'escrita')),
  expira_em     timestamptz,
  ultimo_uso    timestamptz,
  revogado_em   timestamptz,
  criado_em     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tokens_api_usuario ON tokens_api (usuario_id);
INSERT INTO schema_migracoes (versao) VALUES ('010_api_completa.sql');

-- api/migracoes/011_mni_pje.sql
-- MNI (Modelo Nacional de Interoperabilidade, CNJ, versão 2.2.2) do PJe: consulta do processo com a credencial do
-- advogado (CPF + senha do PJe e, se o tribunal exigir, o certificado A1 em TLS mútuo).
-- Traz o que o DataJud e o DJEN não trazem: valor da causa, partes com CPF/CNPJ e a lista de documentos dos autos.
-- Os documentos não ficam guardados: são baixados na hora, sob pedido, e cada download fica registrado.

-- credencial de cada advogado em cada tribunal (pessoal: a senha e o certificado são dele)
CREATE TABLE credenciais_mni (
  id                 serial PRIMARY KEY,
  conta_id           integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  usuario_id         integer NOT NULL,
  tribunal           text NOT NULL,          -- índice do DataJud: tjmt, trt1, trf1...
  endpoint           text NOT NULL,          -- https://...jus.br/.../intercomunicacao
  cpf                text NOT NULL,
  senha_cifrada      text,                   -- senha do PJe (src/segredos.js)
  pfx_cifrado        text,                   -- certificado A1 (.pfx em base64, cifrado)
  pfx_senha_cifrada  text,
  certificado        jsonb,                  -- titular, emissor e validade (para a tela; nunca a chave)
  ultimo_uso         timestamptz,
  ultimo_erro        text,
  criado_em          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, usuario_id, tribunal),
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE CASCADE
);

ALTER TABLE processos
  ADD COLUMN IF NOT EXISTS valor_causa numeric(16, 2),
  ADD COLUMN competencia integer,
  ADD COLUMN codigo_localidade text,
  ADD COLUMN mni_consultado_em timestamptz,
  ADD COLUMN mni_erro text;

-- partes vindas do MNI (substituídas a cada consulta)
CREATE TABLE processo_partes (
  id            serial PRIMARY KEY,
  conta_id      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  processo_id   integer NOT NULL,
  polo          text NOT NULL,               -- AT, PA, TC, FL, TJ, AD, VI (MNI)
  nome          text NOT NULL,
  tipo_pessoa   text,                        -- fisica, juridica, autoridade, orgaorepresentacao
  documento     text,                        -- CPF/CNPJ (só dígitos)
  advogados     jsonb NOT NULL DEFAULT '[]', -- [{ nome, oab, tipo }]
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE CASCADE
);
CREATE INDEX processo_partes_processo ON processo_partes (conta_id, processo_id);

-- lista de documentos dos autos (só os metadados)
CREATE TABLE processo_documentos (
  id             serial PRIMARY KEY,
  conta_id       integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  processo_id    integer NOT NULL,
  id_documento   text NOT NULL,              -- idDocumento no tribunal
  tipo           text,
  descricao      text,
  data_hora      timestamptz,
  mimetype       text,
  nivel_sigilo   integer,
  vinculado_a    text,                       -- idDocumento do documento principal (anexos)
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, processo_id, id_documento),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE CASCADE
);

-- cada consulta e cada download pelo MNI (quem, quando, o quê)
CREATE TABLE mni_acessos (
  id             serial PRIMARY KEY,
  conta_id       integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  usuario_id     integer,
  processo_id    integer,
  acao           text NOT NULL CHECK (acao IN ('consulta', 'documento', 'teste')),
  id_documento   text,
  ok             boolean NOT NULL,
  erro           text,
  criado_em      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mni_acessos_conta ON mni_acessos (conta_id, criado_em DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['credenciais_mni', 'mni_acessos'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
  END LOOP;
  -- partes e documentos seguem a visibilidade do processo (como as movimentações, migracoes/008)
  FOREACH t IN ARRAY ARRAY['processo_partes', 'processo_documentos'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual() AND EXISTS (SELECT 1 FROM processos p WHERE p.id = %I.processo_id)) WITH CHECK (conta_id = conta_atual())', t, t);
  END LOOP;
END $$;
INSERT INTO schema_migracoes (versao) VALUES ('011_mni_pje.sql');

-- api/migracoes/012_mni_revisao.sql
-- Revisão do MNI (PR #38): travas no banco, além das consultas.

-- 1) Credencial do PJe é PESSOAL: a RLS passa a isolar também por usuário (não só pelo filtro da consulta).
--    Rotina do servidor (sem usuário na sessão, usuario_atual() IS NULL) continua enxergando as do escritório.
DROP POLICY isolamento ON credenciais_mni;
CREATE POLICY isolamento ON credenciais_mni
  USING (conta_id = conta_atual() AND (usuario_atual() IS NULL OR usuario_id = usuario_atual()))
  WITH CHECK (conta_id = conta_atual() AND (usuario_atual() IS NULL OR usuario_id = usuario_atual()));

-- 2) Registro de acessos ao MNI é SÓ DE INCLUSÃO (issue #27): o papel do app lê e inclui, nunca altera nem apaga.
--    a) RLS: só há política de leitura e de inclusão (sem UPDATE/DELETE, nenhuma linha é alcançada);
--    b) permissão: src/migrar.js revoga UPDATE, DELETE e TRUNCATE do papel do app em toda tabela marcada com o
--       comentário "somente-inclusao" (o GRANT geral de cada migração não desfaz isso).
--    Quem é dono das tabelas (migração) continua podendo apagar, ex.: o escritório inteiro em ON DELETE CASCADE.
DROP POLICY isolamento ON mni_acessos;
CREATE POLICY leitura ON mni_acessos FOR SELECT USING (conta_id = conta_atual());
-- e o registro é de quem está na sessão: ninguém inclui acesso em nome de outra pessoa da equipe
CREATE POLICY inclusao ON mni_acessos FOR INSERT
  WITH CHECK (conta_id = conta_atual() AND (usuario_atual() IS NULL OR usuario_id = usuario_atual()));
COMMENT ON TABLE mni_acessos IS 'somente-inclusao: trilha de auditoria do MNI (quem consultou/baixou o quê e quando)';
INSERT INTO schema_migracoes (versao) VALUES ('012_mni_revisao.sql');

-- api/migracoes/013_calendarios_forenses.sql
-- Calendários forenses oficiais por tribunal (feriados, recesso e pontos facultativos), com a fonte de cada linha.
-- Tabela GLOBAL (não é de um escritório): todos os escritórios leem a mesma, a aplicação só consegue LER (RLS só com
-- política de SELECT; o dono das tabelas, que roda as migrações, não é barrado). Dados novos entram por migração.
--
-- Como cada dia vale na contagem de prazo (CPC, art. 216: são feriados, para efeito forense, os dias sem expediente):
--   feriado, recesso, expediente_suspenso → dia não útil (o tribunal declarou que não há expediente);
--   ponto_facultativo    → NÃO muda o vencimento; só gera aviso (o prazo corre, a não ser que o tribunal suspenda o
--                          expediente: confira no ato do tribunal);
--   comarca preenchida   → vale só naquela comarca (hoje a contagem ainda não usa linhas de comarca).
-- Ano coberto por um tribunal = existe ao menos uma linha dele naquele ano: nesse ano o calendário do tribunal
-- SUBSTITUI a lista genérica de feriados nacionais (ex.: o TJPE transferiu o Corpus Christi de 4 para 22/06/2026).
CREATE TABLE calendarios_forenses (
  id           serial PRIMARY KEY,
  tribunal     text NOT NULL,                 -- mesmo índice do DataJud: tjes, tjdft, tjpe...
  comarca      text,
  data         date NOT NULL,
  tipo         text NOT NULL CHECK (tipo IN ('feriado', 'recesso', 'expediente_suspenso', 'ponto_facultativo')),
  descricao    text NOT NULL,
  base_legal   text,
  fonte_url    text NOT NULL,
  conferido_em date NOT NULL
);
CREATE UNIQUE INDEX calendarios_forenses_unico ON calendarios_forenses (tribunal, coalesce(comarca, ''), data);
CREATE INDEX calendarios_forenses_busca ON calendarios_forenses (tribunal, data);
ALTER TABLE calendarios_forenses ENABLE ROW LEVEL SECURITY;
CREATE POLICY calendarios_forenses_leitura ON calendarios_forenses FOR SELECT USING (true);

INSERT INTO calendarios_forenses (tribunal, comarca, data, tipo, descricao, base_legal, fonte_url, conferido_em) VALUES
  ('tjes', NULL, '2026-01-01', 'recesso', 'Recesso Forense', 'art. 141 da Lei Complementar Estadual 234/2002, alínea e', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-01-02', 'recesso', 'Recesso Forense', 'art. 141 da Lei Complementar Estadual 234/2002, alínea e', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-01-03', 'recesso', 'Recesso Forense', 'art. 141 da Lei Complementar Estadual 234/2002, alínea e', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-01-04', 'recesso', 'Recesso Forense', 'art. 141 da Lei Complementar Estadual 234/2002, alínea e', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-01-05', 'recesso', 'Recesso Forense', 'art. 141 da Lei Complementar Estadual 234/2002, alínea e', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-01-06', 'recesso', 'Recesso Forense', 'art. 141 da Lei Complementar Estadual 234/2002, alínea e', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-02-16', 'feriado', 'Carnaval', 'art. 141 da Lei Complementar Estadual 234/2002, alínea b', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-02-17', 'feriado', 'Carnaval', 'art. 141 da Lei Complementar Estadual 234/2002, alínea b', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-02-18', 'feriado', 'Quarta-Feira de Cinzas', 'art. 141 da Lei Complementar Estadual 234/2002, alínea b', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-04-02', 'feriado', 'Quinta-Feira da Semana Santa', 'art. 141 da Lei Complementar Estadual 234/2002, alínea a', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-04-03', 'feriado', 'Sexta-Feira da Semana Santa', 'art. 141 da Lei Complementar Estadual 234/2002, alínea a', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-04-13', 'feriado', 'Nossa Senhora da Penha', 'art. 1º da Lei Estadual 11.010/2019', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-04-20', 'ponto_facultativo', 'Ponto facultativo', NULL, 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-04-21', 'feriado', 'Tiradentes', 'Lei Federal 662/1949', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-05-01', 'feriado', 'Dia do Trabalho', 'Lei Federal 662/1949', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-06-04', 'feriado', 'Corpus Christi', NULL, 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-06-05', 'ponto_facultativo', 'Ponto facultativo', NULL, 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-08-10', 'ponto_facultativo', 'Ponto facultativo', NULL, 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-08-11', 'feriado', 'Dia do Advogado', 'art. 141 da Lei Complementar Estadual 234/2002, alínea d', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-09-07', 'feriado', 'Independência do Brasil', 'Lei Federal 662/1949', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-10-12', 'feriado', 'Nossa Senhora Aparecida', 'art. 141 da Lei Complementar Estadual 234/2002, alínea d', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-10-28', 'ponto_facultativo', 'Dia do Servidor Público (a página lista os dias 28 e 30; conferir qual vale)', 'art. 293 da Lei Complementar Estadual 46/1994', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-10-30', 'ponto_facultativo', 'Dia do Servidor Público (a página lista os dias 28 e 30; conferir qual vale)', 'art. 293 da Lei Complementar Estadual 46/1994', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-11-02', 'feriado', 'Finados', 'Lei Federal 662/1949', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-11-15', 'feriado', 'Proclamação da República', 'Lei Federal 662/1949', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-11-20', 'feriado', 'Dia Nacional de Zumbi dos Palmares e da Consciência Negra', 'Lei Federal 14.759/2023', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-12-07', 'ponto_facultativo', 'Ponto facultativo', NULL, 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-12-08', 'feriado', 'Dia da Justiça', 'art. 141 da Lei Complementar Estadual 234/2002, alínea d', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-12-20', 'recesso', 'Recesso Forense', 'art. 141 da Lei Complementar Estadual 234/2002, alínea e', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-12-21', 'recesso', 'Recesso Forense', 'art. 141 da Lei Complementar Estadual 234/2002, alínea e', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-12-22', 'recesso', 'Recesso Forense', 'art. 141 da Lei Complementar Estadual 234/2002, alínea e', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-12-23', 'recesso', 'Recesso Forense', 'art. 141 da Lei Complementar Estadual 234/2002, alínea e', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-12-24', 'recesso', 'Recesso Forense', 'art. 141 da Lei Complementar Estadual 234/2002, alínea e', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-12-25', 'recesso', 'Recesso Forense', 'art. 141 da Lei Complementar Estadual 234/2002, alínea e', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-12-26', 'recesso', 'Recesso Forense', 'art. 141 da Lei Complementar Estadual 234/2002, alínea e', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-12-27', 'recesso', 'Recesso Forense', 'art. 141 da Lei Complementar Estadual 234/2002, alínea e', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-12-28', 'recesso', 'Recesso Forense', 'art. 141 da Lei Complementar Estadual 234/2002, alínea e', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-12-29', 'recesso', 'Recesso Forense', 'art. 141 da Lei Complementar Estadual 234/2002, alínea e', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-12-30', 'recesso', 'Recesso Forense', 'art. 141 da Lei Complementar Estadual 234/2002, alínea e', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjes', NULL, '2026-12-31', 'recesso', 'Recesso Forense', 'art. 141 da Lei Complementar Estadual 234/2002, alínea e', 'https://www.tjes.jus.br/consultas/feriados', '2026-12-07'),
  ('tjdft', NULL, '2026-01-01', 'feriado', 'Confraternização Universal', NULL, 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-01-02', 'recesso', 'Recesso Forense', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-01-03', 'recesso', 'Recesso Forense', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-01-04', 'recesso', 'Recesso Forense', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-01-05', 'recesso', 'Recesso Forense', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-01-06', 'recesso', 'Recesso Forense', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-02-16', 'feriado', 'Feriado forense (Carnaval e Quarta-Feira de Cinzas)', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-02-17', 'feriado', 'Feriado forense (Carnaval e Quarta-Feira de Cinzas)', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-02-18', 'feriado', 'Feriado forense (Carnaval e Quarta-Feira de Cinzas)', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-04-01', 'feriado', 'Semana Santa', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-04-02', 'feriado', 'Semana Santa', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-04-03', 'feriado', 'Semana Santa', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-04-04', 'feriado', 'Semana Santa', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-04-05', 'feriado', 'Semana Santa', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-04-20', 'ponto_facultativo', 'Ponto facultativo', 'Portaria Conjunta 105/2025', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-04-21', 'feriado', 'Tiradentes', 'Lei 662/1949', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-05-01', 'feriado', 'Dia Mundial do Trabalho', 'art. 1º da Lei 662/1949', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-06-04', 'feriado', 'Corpus Christi', NULL, 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-06-05', 'ponto_facultativo', 'Ponto facultativo', 'Portaria Conjunta 105/2025', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-06-29', 'ponto_facultativo', 'Ponto facultativo', 'Portaria Conjunta 48/2026', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-08-10', 'ponto_facultativo', 'Ponto facultativo', 'Portaria Conjunta 105/2025', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-08-11', 'feriado', 'Feriado forense', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-09-07', 'feriado', 'Independência do Brasil', 'art. 1º da Lei 662/1949', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-10-12', 'feriado', 'Nossa Senhora Aparecida', 'art. 1º da Lei 6.802/1980', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-10-30', 'ponto_facultativo', 'Dia do Servidor Público', 'Lei 8.112/1990 e Portaria Conjunta 105/2025', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-11-01', 'feriado', 'Feriado forense (Finados)', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-11-02', 'feriado', 'Feriado forense (Finados)', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-11-15', 'feriado', 'Proclamação da República', 'art. 1º da Lei 662/1949', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-11-20', 'feriado', 'Dia Nacional de Zumbi e da Consciência Negra', 'Lei 14.759/2023', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-12-07', 'ponto_facultativo', 'Ponto facultativo', 'Portaria Conjunta 105/2025', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-12-08', 'feriado', 'Feriado forense (Dia da Justiça)', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-12-20', 'recesso', 'Recesso Forense', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-12-21', 'recesso', 'Recesso Forense', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-12-22', 'recesso', 'Recesso Forense', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-12-23', 'recesso', 'Recesso Forense', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-12-26', 'recesso', 'Recesso Forense', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-12-27', 'recesso', 'Recesso Forense', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-12-28', 'recesso', 'Recesso Forense', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-12-29', 'recesso', 'Recesso Forense', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-12-30', 'recesso', 'Recesso Forense', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-12-24', 'feriado', 'Véspera de Natal', NULL, 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-12-25', 'feriado', 'Natal', 'art. 1º da Lei 662/1949', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjdft', NULL, '2026-12-31', 'feriado', 'Véspera de Ano Novo', NULL, 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos', '2026-12-07'),
  ('tjpe', NULL, '2026-01-01', 'feriado', 'Confraternização Universal', 'Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-02-16', 'feriado', 'Carnaval', 'Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-02-17', 'feriado', 'Carnaval', 'Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-02-18', 'feriado', 'Quarta-Feira de Cinzas', 'Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-03-06', 'feriado', 'Data Magna de Pernambuco', 'Lei Estadual 16.241/2017; Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-04-02', 'feriado', 'Semana Santa (Paixão de Cristo)', 'Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-04-03', 'feriado', 'Semana Santa (Paixão de Cristo)', 'Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-04-05', 'feriado', 'Páscoa', 'Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-04-21', 'feriado', 'Tiradentes', 'Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-05-01', 'feriado', 'Dia do Trabalho', 'Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-06-22', 'feriado', 'Corpus Christi (transferido de 04/06)', 'Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-06-24', 'feriado', 'São João', 'Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-08-10', 'feriado', 'Dia dos Cursos Jurídicos (antecipado de 11/08)', 'art. 94 do COJE (LC 100/2007); Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-09-07', 'feriado', 'Independência do Brasil', 'Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-10-12', 'feriado', 'Nossa Senhora Aparecida', 'Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-10-30', 'feriado', 'Dia do Servidor Público (transferido de 28/10)', 'Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-11-02', 'feriado', 'Finados', 'Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-11-15', 'feriado', 'Proclamação da República', 'Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-11-20', 'feriado', 'Dia Nacional de Zumbi e da Consciência Negra', 'Lei Federal 14.759/2023; Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-12-08', 'feriado', 'Nossa Senhora da Conceição e Dia da Justiça', 'Decreto-Lei 8.292/1945 c/c Decreto-Lei 1.408/1951, art. 5º; Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-12-25', 'feriado', 'Natal', 'Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-01-02', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-01-03', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-01-04', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-01-05', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-01-06', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-06-23', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-06-25', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-06-26', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-06-27', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-06-28', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-06-29', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-06-30', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-12-20', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-12-21', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-12-22', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-12-23', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-12-24', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-12-26', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-12-27', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-12-28', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-12-29', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-12-30', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', NULL, '2026-12-31', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07'),
  ('tjpe', 'Recife', '2026-07-16', 'feriado', 'Nossa Senhora do Carmo (feriado municipal do Recife)', 'Ato Conjunto 43/2025 (DJe 304/2025, de 14/10/2025)', 'https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026', '2026-12-07');
INSERT INTO schema_migracoes (versao) VALUES ('013_calendarios_forenses.sql');

-- api/migracoes/014_calendarios_tjsp_tjmg_tjpr_2026.sql
-- Calendários forenses oficiais de 2026: TJSP, TJMG e TJPR (fonte e data de conferência em cada linha).
-- Só entram tribunais com o ano completo: calendário parcial faria o ano contar como "coberto" e daria prazo errado.
-- Leia antes de usar: api/README.md, seção "Calendários forenses oficiais".
-- TJSP: o calendário vale para o Foro Judicial; as suspensões locais por comarca (em geral só de processos físicos)
--       são publicadas à parte e não entram aqui.
-- TJMG: o calendário estadual NÃO inclui Corpus Christi (só feriado municipal, no anexo da portaria); as linhas de
--       Belo Horizonte ficam em comarca e ainda não entram na conta.
-- TJPR: o decreto lista só feriados e suspensões; o recesso de 20/12 a 20/01 vem da regra geral (CPC, art. 220).
INSERT INTO calendarios_forenses (tribunal, comarca, data, tipo, descricao, base_legal, fonte_url, conferido_em) VALUES
  ('tjsp', NULL, '2026-02-16', 'feriado', 'Carnaval', 'Provimento CSM 2.813/2025 (DJe 25/11/2025), art. 1º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-02-17', 'feriado', 'Carnaval', 'Provimento CSM 2.813/2025 (DJe 25/11/2025), art. 1º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-04-02', 'feriado', 'Endoenças', 'Provimento CSM 2.813/2025 (DJe 25/11/2025), art. 1º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-04-03', 'feriado', 'Sexta-feira da Paixão', 'Provimento CSM 2.813/2025 (DJe 25/11/2025), art. 1º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-04-21', 'feriado', 'Tiradentes', 'Provimento CSM 2.813/2025 (DJe 25/11/2025), art. 1º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-05-01', 'feriado', 'Dia do Trabalho', 'Provimento CSM 2.813/2025 (DJe 25/11/2025), art. 1º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-06-04', 'feriado', 'Corpus Christi', 'Provimento CSM 2.813/2025 (DJe 25/11/2025), art. 1º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-07-09', 'feriado', 'Data Magna do Estado de São Paulo', 'Provimento CSM 2.813/2025 (DJe 25/11/2025), art. 1º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-09-07', 'feriado', 'Independência do Brasil', 'Provimento CSM 2.813/2025 (DJe 25/11/2025), art. 1º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-10-12', 'feriado', 'Nossa Senhora Aparecida', 'Provimento CSM 2.813/2025 (DJe 25/11/2025), art. 1º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-11-02', 'feriado', 'Finados', 'Provimento CSM 2.813/2025 (DJe 25/11/2025), art. 1º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-11-20', 'feriado', 'Dia Nacional de Zumbi e da Consciência Negra', 'Provimento CSM 2.813/2025 (DJe 25/11/2025), art. 1º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-12-08', 'feriado', 'Dia da Justiça', 'Provimento CSM 2.813/2025 (DJe 25/11/2025), art. 1º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-04-20', 'expediente_suspenso', 'Suspensão de expediente', 'Provimento CSM 2.813/2025 (DJe 25/11/2025), art. 1º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-06-05', 'expediente_suspenso', 'Suspensão de expediente', 'Provimento CSM 2.813/2025 (DJe 25/11/2025), art. 1º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-07-10', 'expediente_suspenso', 'Suspensão de expediente', 'Provimento CSM 2.813/2025 (DJe 25/11/2025), art. 1º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-12-07', 'expediente_suspenso', 'Suspensão de expediente', 'Provimento CSM 2.813/2025 (DJe 25/11/2025), art. 1º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-10-30', 'expediente_suspenso', 'Dia do Servidor Público (transferido de 28/10; plantão judiciário)', 'Provimento CSM 2.845/2026 (DJe 02/10/2026); calendário oficial do TJSP', 'https://www.tjsp.jus.br/Download/Comunicacao/Marketing/Links/CALENDARIO-2026-final.pdf?d=1766172303338', '2026-12-07'),
  ('tjsp', NULL, '2026-02-18', 'ponto_facultativo', 'Quarta-Feira de Cinzas: expediente e atendimento a partir das 13h (não é dia sem expediente)', 'Provimento CSM 2.813/2025, art. 2º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-01-01', 'recesso', 'Recesso Forense', 'Provimento CSM 2.813/2025, art. 1º, §1º; RITJSP art. 116, §2º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-01-02', 'recesso', 'Recesso Forense', 'Provimento CSM 2.813/2025, art. 1º, §1º; RITJSP art. 116, §2º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-01-03', 'recesso', 'Recesso Forense', 'Provimento CSM 2.813/2025, art. 1º, §1º; RITJSP art. 116, §2º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-01-04', 'recesso', 'Recesso Forense', 'Provimento CSM 2.813/2025, art. 1º, §1º; RITJSP art. 116, §2º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-01-05', 'recesso', 'Recesso Forense', 'Provimento CSM 2.813/2025, art. 1º, §1º; RITJSP art. 116, §2º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-01-06', 'recesso', 'Recesso Forense', 'Provimento CSM 2.813/2025, art. 1º, §1º; RITJSP art. 116, §2º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-12-20', 'recesso', 'Recesso Forense', 'Provimento CSM 2.813/2025, art. 1º, §1º; RITJSP art. 116, §2º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-12-21', 'recesso', 'Recesso Forense', 'Provimento CSM 2.813/2025, art. 1º, §1º; RITJSP art. 116, §2º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-12-22', 'recesso', 'Recesso Forense', 'Provimento CSM 2.813/2025, art. 1º, §1º; RITJSP art. 116, §2º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-12-23', 'recesso', 'Recesso Forense', 'Provimento CSM 2.813/2025, art. 1º, §1º; RITJSP art. 116, §2º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-12-24', 'recesso', 'Recesso Forense', 'Provimento CSM 2.813/2025, art. 1º, §1º; RITJSP art. 116, §2º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-12-25', 'recesso', 'Recesso Forense', 'Provimento CSM 2.813/2025, art. 1º, §1º; RITJSP art. 116, §2º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-12-26', 'recesso', 'Recesso Forense', 'Provimento CSM 2.813/2025, art. 1º, §1º; RITJSP art. 116, §2º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-12-27', 'recesso', 'Recesso Forense', 'Provimento CSM 2.813/2025, art. 1º, §1º; RITJSP art. 116, §2º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-12-28', 'recesso', 'Recesso Forense', 'Provimento CSM 2.813/2025, art. 1º, §1º; RITJSP art. 116, §2º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-12-29', 'recesso', 'Recesso Forense', 'Provimento CSM 2.813/2025, art. 1º, §1º; RITJSP art. 116, §2º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-12-30', 'recesso', 'Recesso Forense', 'Provimento CSM 2.813/2025, art. 1º, §1º; RITJSP art. 116, §2º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjsp', NULL, '2026-12-31', 'recesso', 'Recesso Forense', 'Provimento CSM 2.813/2025, art. 1º, §1º; RITJSP art. 116, §2º', 'https://esaj.tjsp.jus.br/gcn-services/api/publico/origemnormaleg/arquivo/lXJ1041xK4/RY1PXz518K', '2026-12-07'),
  ('tjmg', NULL, '2026-01-01', 'feriado', 'Confraternização Universal', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-01-02', 'recesso', 'Feriado Forense', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-01-03', 'recesso', 'Feriado Forense', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-01-04', 'recesso', 'Feriado Forense', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-01-05', 'recesso', 'Feriado Forense', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-01-06', 'recesso', 'Feriado Forense', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-02-16', 'feriado', 'Carnaval', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-02-17', 'feriado', 'Carnaval', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-02-18', 'feriado', 'Quarta-feira de Cinzas', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-04-01', 'feriado', 'Semana Santa', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-04-02', 'feriado', 'Semana Santa', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-04-03', 'feriado', 'Semana Santa', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-04-21', 'feriado', 'Tiradentes e Data Magna do Estado de Minas Gerais', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-05-01', 'feriado', 'Dia do Trabalho', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-09-07', 'feriado', 'Independência do Brasil', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-10-12', 'feriado', 'Nossa Senhora Aparecida', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-10-30', 'feriado', 'Dia do Funcionário Público', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-11-02', 'feriado', 'Finados', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-11-15', 'feriado', 'Proclamação da República', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-11-20', 'feriado', 'Dia Nacional de Zumbi e da Consciência Negra', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-12-08', 'feriado', 'Dia da Justiça', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-12-25', 'feriado', 'Natal', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-04-20', 'expediente_suspenso', 'Sem expediente forense', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º, parágrafo único', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-12-07', 'expediente_suspenso', 'Sem expediente forense', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º, parágrafo único', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-12-20', 'recesso', 'Feriado Forense', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-12-21', 'recesso', 'Feriado Forense', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-12-22', 'recesso', 'Feriado Forense', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-12-23', 'recesso', 'Feriado Forense', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-12-24', 'recesso', 'Feriado Forense', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-12-26', 'recesso', 'Feriado Forense', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-12-27', 'recesso', 'Feriado Forense', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-12-28', 'recesso', 'Feriado Forense', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-12-29', 'recesso', 'Feriado Forense', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-12-30', 'recesso', 'Feriado Forense', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', NULL, '2026-12-31', 'recesso', 'Feriado Forense', 'Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), art. 1º', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', 'Belo Horizonte', '2026-06-04', 'feriado', 'Corpus Christi (feriado municipal de Belo Horizonte)', 'Portaria Conjunta 1.798/PR/2026, art. 2º, I', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', 'Belo Horizonte', '2026-06-05', 'expediente_suspenso', 'Sem expediente forense na Comarca de Belo Horizonte', 'Portaria Conjunta 1.798/PR/2026, art. 2º, parágrafo único', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjmg', 'Belo Horizonte', '2026-08-15', 'feriado', 'Assunção de Nossa Senhora (feriado municipal de Belo Horizonte)', 'Portaria Conjunta 1.798/PR/2026, art. 2º, II', 'https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf', '2026-12-07'),
  ('tjpr', NULL, '2026-01-01', 'feriado', 'Confraternização Universal', 'Decreto Judiciário 621/2025-P-SEP, art. 1º', 'https://www.tjpr.jus.br/documents/d/comunicacao/sei_12428873_decreto', '2026-12-07'),
  ('tjpr', NULL, '2026-02-17', 'feriado', 'Carnaval', 'Decreto Judiciário 621/2025-P-SEP, art. 1º', 'https://www.tjpr.jus.br/documents/d/comunicacao/sei_12428873_decreto', '2026-12-07'),
  ('tjpr', NULL, '2026-04-03', 'feriado', 'Paixão de Cristo', 'Decreto Judiciário 621/2025-P-SEP, art. 1º', 'https://www.tjpr.jus.br/documents/d/comunicacao/sei_12428873_decreto', '2026-12-07'),
  ('tjpr', NULL, '2026-04-21', 'feriado', 'Tiradentes', 'Decreto Judiciário 621/2025-P-SEP, art. 1º', 'https://www.tjpr.jus.br/documents/d/comunicacao/sei_12428873_decreto', '2026-12-07'),
  ('tjpr', NULL, '2026-05-01', 'feriado', 'Dia do Trabalho', 'Decreto Judiciário 621/2025-P-SEP, art. 1º', 'https://www.tjpr.jus.br/documents/d/comunicacao/sei_12428873_decreto', '2026-12-07'),
  ('tjpr', NULL, '2026-06-04', 'feriado', 'Corpus Christi', 'Decreto Judiciário 621/2025-P-SEP, art. 1º', 'https://www.tjpr.jus.br/documents/d/comunicacao/sei_12428873_decreto', '2026-12-07'),
  ('tjpr', NULL, '2026-09-07', 'feriado', 'Independência do Brasil', 'Decreto Judiciário 621/2025-P-SEP, art. 1º', 'https://www.tjpr.jus.br/documents/d/comunicacao/sei_12428873_decreto', '2026-12-07'),
  ('tjpr', NULL, '2026-10-12', 'feriado', 'Nossa Senhora Aparecida', 'Decreto Judiciário 621/2025-P-SEP, art. 1º', 'https://www.tjpr.jus.br/documents/d/comunicacao/sei_12428873_decreto', '2026-12-07'),
  ('tjpr', NULL, '2026-10-30', 'feriado', 'Dia do Funcionário Público (transferido de 28/10)', 'Decreto Judiciário 621/2025-P-SEP, art. 1º', 'https://www.tjpr.jus.br/documents/d/comunicacao/sei_12428873_decreto', '2026-12-07'),
  ('tjpr', NULL, '2026-11-02', 'feriado', 'Finados', 'Decreto Judiciário 621/2025-P-SEP, art. 1º', 'https://www.tjpr.jus.br/documents/d/comunicacao/sei_12428873_decreto', '2026-12-07'),
  ('tjpr', NULL, '2026-11-15', 'feriado', 'Proclamação da República', 'Decreto Judiciário 621/2025-P-SEP, art. 1º', 'https://www.tjpr.jus.br/documents/d/comunicacao/sei_12428873_decreto', '2026-12-07'),
  ('tjpr', NULL, '2026-11-20', 'feriado', 'Dia Nacional de Zumbi e da Consciência Negra', 'Decreto Judiciário 621/2025-P-SEP, art. 1º', 'https://www.tjpr.jus.br/documents/d/comunicacao/sei_12428873_decreto', '2026-12-07'),
  ('tjpr', NULL, '2026-12-18', 'feriado', 'Dia da Justiça (transferido de 08/12)', 'Decreto Judiciário 621/2025-P-SEP, art. 1º', 'https://www.tjpr.jus.br/documents/d/comunicacao/sei_12428873_decreto', '2026-12-07'),
  ('tjpr', NULL, '2026-12-25', 'feriado', 'Natal', 'Decreto Judiciário 621/2025-P-SEP, art. 1º', 'https://www.tjpr.jus.br/documents/d/comunicacao/sei_12428873_decreto', '2026-12-07'),
  ('tjpr', 'Curitiba', '2026-09-08', 'feriado', 'Padroeira de Curitiba (só no Município de Curitiba)', 'Decreto Judiciário 621/2025-P-SEP, art. 1º', 'https://www.tjpr.jus.br/documents/d/comunicacao/sei_12428873_decreto', '2026-12-07'),
  ('tjpr', NULL, '2026-02-16', 'expediente_suspenso', 'Véspera de Carnaval (compensação de 1 hora)', 'Decreto Judiciário 621/2025-P-SEP, art. 2º', 'https://www.tjpr.jus.br/documents/d/comunicacao/sei_12428873_decreto', '2026-12-07'),
  ('tjpr', NULL, '2026-04-02', 'expediente_suspenso', 'Quinta-feira Santa (compensação de 1 hora)', 'Decreto Judiciário 621/2025-P-SEP, art. 2º', 'https://www.tjpr.jus.br/documents/d/comunicacao/sei_12428873_decreto', '2026-12-07'),
  ('tjpr', NULL, '2026-04-20', 'expediente_suspenso', 'Suspensão de expediente (compensação de 1 hora)', 'Decreto Judiciário 621/2025-P-SEP, art. 2º', 'https://www.tjpr.jus.br/documents/d/comunicacao/sei_12428873_decreto', '2026-12-07'),
  ('tjpr', NULL, '2026-06-05', 'expediente_suspenso', 'Suspensão de expediente (compensação de 1 hora)', 'Decreto Judiciário 621/2025-P-SEP, art. 2º', 'https://www.tjpr.jus.br/documents/d/comunicacao/sei_12428873_decreto', '2026-12-07'),
  ('tjpr', NULL, '2026-12-24', 'expediente_suspenso', 'Véspera de Natal', 'Decreto Judiciário 621/2025-P-SEP, art. 3º', 'https://www.tjpr.jus.br/documents/d/comunicacao/sei_12428873_decreto', '2026-12-07'),
  ('tjpr', NULL, '2026-12-31', 'expediente_suspenso', 'Véspera de Ano Novo', 'Decreto Judiciário 621/2025-P-SEP, art. 3º', 'https://www.tjpr.jus.br/documents/d/comunicacao/sei_12428873_decreto', '2026-12-07');
INSERT INTO schema_migracoes (versao) VALUES ('014_calendarios_tjsp_tjmg_tjpr_2026.sql');

-- api/migracoes/015_calendarios_tjba_tjsc_2026.sql
-- Calendários forenses oficiais de 2026: TJBA e TJSC (fonte e data de conferência em cada linha).
-- TJBA: Decreto Judiciário 1.050/2025. O art. 5º diz que nas datas listadas não há expediente forense; as datas do art. 6º
--       (horas repostas depois) entram como expediente_suspenso, as demais como feriado. Feriados municipais ficam no
--       Decreto Judiciário 9/2026, por comarca, e não entram aqui. O recesso de fim de 2026 ainda não tinha decreto.
-- TJSC: anexo da Resolução GP 1/2026 como alterado até a Resolução GP 37/2026 (DJe de 10/06/2026). Só as linhas que valem
--       para todas as comarcas; as municipais (dezenas) ficam de fora. Atos posteriores a 10/06/2026 não foram conferidos.
--       O recesso de fim de ano é regulado por resolução à parte; vale a suspensão geral de 20/12 a 20/01 (CPC, art. 220).
INSERT INTO calendarios_forenses (tribunal, comarca, data, tipo, descricao, base_legal, fonte_url, conferido_em) VALUES
  ('tjba', NULL, '2026-01-01', 'feriado', 'Confraternização Universal', 'Decreto Judiciário 1.050/2025 (DJe 3.944, de 05/12/2025), art. 5º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-01-02', 'recesso', 'Recesso judiciário 2025/2026', 'Decreto Judiciário 1.050/2025, art. 2º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-01-03', 'recesso', 'Recesso judiciário 2025/2026', 'Decreto Judiciário 1.050/2025, art. 2º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-01-04', 'recesso', 'Recesso judiciário 2025/2026', 'Decreto Judiciário 1.050/2025, art. 2º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-01-05', 'recesso', 'Recesso judiciário 2025/2026', 'Decreto Judiciário 1.050/2025, art. 2º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-01-06', 'recesso', 'Recesso judiciário 2025/2026', 'Decreto Judiciário 1.050/2025, art. 2º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-02-16', 'feriado', 'Carnaval', 'Decreto Judiciário 1.050/2025 (DJe 3.944, de 05/12/2025), art. 5º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-02-17', 'feriado', 'Carnaval', 'Decreto Judiciário 1.050/2025 (DJe 3.944, de 05/12/2025), art. 5º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-02-18', 'feriado', 'Quarta-feira de Cinzas', 'Decreto Judiciário 1.050/2025 (DJe 3.944, de 05/12/2025), art. 5º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-04-03', 'feriado', 'Sexta-feira Santa', 'Decreto Judiciário 1.050/2025 (DJe 3.944, de 05/12/2025), art. 5º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-04-21', 'feriado', 'Tiradentes', 'Decreto Judiciário 1.050/2025 (DJe 3.944, de 05/12/2025), art. 5º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-05-01', 'feriado', 'Dia do Trabalhador', 'Decreto Judiciário 1.050/2025 (DJe 3.944, de 05/12/2025), art. 5º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-06-04', 'feriado', 'Corpus Christi', 'Decreto Judiciário 1.050/2025 (DJe 3.944, de 05/12/2025), art. 5º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-06-24', 'feriado', 'São João', 'Decreto Judiciário 1.050/2025 (DJe 3.944, de 05/12/2025), art. 5º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-07-02', 'feriado', 'Independência da Bahia', 'Decreto Judiciário 1.050/2025 (DJe 3.944, de 05/12/2025), art. 5º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-08-11', 'feriado', 'Dia do Advogado', 'Decreto Judiciário 1.050/2025 (DJe 3.944, de 05/12/2025), art. 5º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-09-07', 'feriado', 'Independência do Brasil', 'Decreto Judiciário 1.050/2025 (DJe 3.944, de 05/12/2025), art. 5º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-10-12', 'feriado', 'Nossa Senhora Aparecida', 'Decreto Judiciário 1.050/2025 (DJe 3.944, de 05/12/2025), art. 5º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-10-30', 'feriado', 'Dia do Servidor Público (transferido de 28/10)', 'Decreto Judiciário 1.050/2025 (DJe 3.944, de 05/12/2025), art. 5º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-11-02', 'feriado', 'Finados', 'Decreto Judiciário 1.050/2025 (DJe 3.944, de 05/12/2025), art. 5º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-11-20', 'feriado', 'Dia da Consciência Negra', 'Decreto Judiciário 1.050/2025 (DJe 3.944, de 05/12/2025), art. 5º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-12-08', 'feriado', 'Dia da Justiça', 'Decreto Judiciário 1.050/2025 (DJe 3.944, de 05/12/2025), art. 5º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-02-12', 'expediente_suspenso', 'Carnaval (ponto facultativo) - sem expediente forense; horas repostas depois', 'Decreto Judiciário 1.050/2025, arts. 5º e 6º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-02-13', 'expediente_suspenso', 'Carnaval (ponto facultativo) - sem expediente forense; horas repostas depois', 'Decreto Judiciário 1.050/2025, arts. 5º e 6º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-04-02', 'expediente_suspenso', 'Endoenças - sem expediente forense; horas repostas depois', 'Decreto Judiciário 1.050/2025, arts. 5º e 6º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-04-20', 'expediente_suspenso', 'Ponto facultativo (Tiradentes) - sem expediente forense; horas repostas depois', 'Decreto Judiciário 1.050/2025, arts. 5º e 6º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-06-05', 'expediente_suspenso', 'Ponto facultativo (Corpus Christi) - sem expediente forense; horas repostas depois', 'Decreto Judiciário 1.050/2025, arts. 5º e 6º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-06-22', 'expediente_suspenso', 'Ponto facultativo (São João) - sem expediente forense; horas repostas depois', 'Decreto Judiciário 1.050/2025, arts. 5º e 6º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-06-23', 'expediente_suspenso', 'Ponto facultativo (São João) - sem expediente forense; horas repostas depois', 'Decreto Judiciário 1.050/2025, arts. 5º e 6º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-07-03', 'expediente_suspenso', 'Ponto facultativo (Independência da Bahia) - sem expediente forense; horas repostas depois', 'Decreto Judiciário 1.050/2025, arts. 5º e 6º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-08-10', 'expediente_suspenso', 'Ponto facultativo (Cursos Jurídicos e Dia do Magistrado) - sem expediente forense; horas repostas depois', 'Decreto Judiciário 1.050/2025, arts. 5º e 6º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjba', NULL, '2026-12-07', 'expediente_suspenso', 'Ponto facultativo (Dia da Justiça) - sem expediente forense; horas repostas depois', 'Decreto Judiciário 1.050/2025, arts. 5º e 6º', 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf', '2026-12-07'),
  ('tjsc', NULL, '2026-01-01', 'feriado', 'Confraternização Universal', 'Resolução GP 1/2026, Anexo Único, na redação da Resolução GP 37/2026 (DJe 4.744, de 10/06/2026)', 'https://busca.tjsc.jus.br/dje-consulta/rest/diario/caderno?edicao=4744&cdCaderno=4', '2026-12-07'),
  ('tjsc', NULL, '2026-02-16', 'feriado', 'Segunda-feira de Carnaval', 'Resolução GP 1/2026, Anexo Único, na redação da Resolução GP 37/2026 (DJe 4.744, de 10/06/2026)', 'https://busca.tjsc.jus.br/dje-consulta/rest/diario/caderno?edicao=4744&cdCaderno=4', '2026-12-07'),
  ('tjsc', NULL, '2026-02-17', 'feriado', 'Terça-feira de Carnaval', 'Resolução GP 1/2026, Anexo Único, na redação da Resolução GP 37/2026 (DJe 4.744, de 10/06/2026)', 'https://busca.tjsc.jus.br/dje-consulta/rest/diario/caderno?edicao=4744&cdCaderno=4', '2026-12-07'),
  ('tjsc', NULL, '2026-04-02', 'feriado', 'Quinta-feira da Semana Santa', 'Resolução GP 1/2026, Anexo Único, na redação da Resolução GP 37/2026 (DJe 4.744, de 10/06/2026)', 'https://busca.tjsc.jus.br/dje-consulta/rest/diario/caderno?edicao=4744&cdCaderno=4', '2026-12-07'),
  ('tjsc', NULL, '2026-04-03', 'feriado', 'Sexta-feira Santa', 'Resolução GP 1/2026, Anexo Único, na redação da Resolução GP 37/2026 (DJe 4.744, de 10/06/2026)', 'https://busca.tjsc.jus.br/dje-consulta/rest/diario/caderno?edicao=4744&cdCaderno=4', '2026-12-07'),
  ('tjsc', NULL, '2026-04-21', 'feriado', 'Tiradentes', 'Resolução GP 1/2026, Anexo Único, na redação da Resolução GP 37/2026 (DJe 4.744, de 10/06/2026)', 'https://busca.tjsc.jus.br/dje-consulta/rest/diario/caderno?edicao=4744&cdCaderno=4', '2026-12-07'),
  ('tjsc', NULL, '2026-05-01', 'feriado', 'Dia do Trabalho', 'Resolução GP 1/2026, Anexo Único, na redação da Resolução GP 37/2026 (DJe 4.744, de 10/06/2026)', 'https://busca.tjsc.jus.br/dje-consulta/rest/diario/caderno?edicao=4744&cdCaderno=4', '2026-12-07'),
  ('tjsc', NULL, '2026-06-04', 'feriado', 'Corpus Christi', 'Resolução GP 1/2026, Anexo Único, na redação da Resolução GP 37/2026 (DJe 4.744, de 10/06/2026)', 'https://busca.tjsc.jus.br/dje-consulta/rest/diario/caderno?edicao=4744&cdCaderno=4', '2026-12-07'),
  ('tjsc', NULL, '2026-09-07', 'feriado', 'Independência do Brasil', 'Resolução GP 1/2026, Anexo Único, na redação da Resolução GP 37/2026 (DJe 4.744, de 10/06/2026)', 'https://busca.tjsc.jus.br/dje-consulta/rest/diario/caderno?edicao=4744&cdCaderno=4', '2026-12-07'),
  ('tjsc', NULL, '2026-10-12', 'feriado', 'Nossa Senhora Aparecida', 'Resolução GP 1/2026, Anexo Único, na redação da Resolução GP 37/2026 (DJe 4.744, de 10/06/2026)', 'https://busca.tjsc.jus.br/dje-consulta/rest/diario/caderno?edicao=4744&cdCaderno=4', '2026-12-07'),
  ('tjsc', NULL, '2026-11-02', 'feriado', 'Finados', 'Resolução GP 1/2026, Anexo Único, na redação da Resolução GP 37/2026 (DJe 4.744, de 10/06/2026)', 'https://busca.tjsc.jus.br/dje-consulta/rest/diario/caderno?edicao=4744&cdCaderno=4', '2026-12-07'),
  ('tjsc', NULL, '2026-11-15', 'feriado', 'Proclamação da República', 'Resolução GP 1/2026, Anexo Único, na redação da Resolução GP 37/2026 (DJe 4.744, de 10/06/2026)', 'https://busca.tjsc.jus.br/dje-consulta/rest/diario/caderno?edicao=4744&cdCaderno=4', '2026-12-07'),
  ('tjsc', NULL, '2026-11-20', 'feriado', 'Dia Nacional de Zumbi e da Consciência Negra', 'Resolução GP 1/2026, Anexo Único, na redação da Resolução GP 37/2026 (DJe 4.744, de 10/06/2026)', 'https://busca.tjsc.jus.br/dje-consulta/rest/diario/caderno?edicao=4744&cdCaderno=4', '2026-12-07'),
  ('tjsc', NULL, '2026-12-08', 'feriado', 'Dia da Justiça (efeitos forenses)', 'Resolução GP 1/2026, Anexo Único, na redação da Resolução GP 37/2026 (DJe 4.744, de 10/06/2026)', 'https://busca.tjsc.jus.br/dje-consulta/rest/diario/caderno?edicao=4744&cdCaderno=4', '2026-12-07'),
  ('tjsc', NULL, '2026-12-25', 'feriado', 'Natal', 'Resolução GP 1/2026, Anexo Único, na redação da Resolução GP 37/2026 (DJe 4.744, de 10/06/2026)', 'https://busca.tjsc.jus.br/dje-consulta/rest/diario/caderno?edicao=4744&cdCaderno=4', '2026-12-07'),
  ('tjsc', NULL, '2026-10-28', 'ponto_facultativo', 'Dia do Funcionário Público (o anexo de 10/06 lista 28/10; outros tribunais transferiram para 30/10: conferir ato posterior)', 'Resolução GP 1/2026, Anexo Único, na redação da Resolução GP 37/2026 (DJe 4.744, de 10/06/2026)', 'https://busca.tjsc.jus.br/dje-consulta/rest/diario/caderno?edicao=4744&cdCaderno=4', '2026-12-07');
INSERT INTO schema_migracoes (versao) VALUES ('015_calendarios_tjba_tjsc_2026.sql');

-- api/migracoes/016_calendario_tjrs_2026_2027.sql
-- Calendário forense oficial do TJRS: 2026 (Ato 05/2025-OE) e 2027 (Ato 06/2026-OE). Primeiro tribunal com dois anos.
-- Os atos listam só feriados nacionais e dias santificados; o TJRS NÃO tem Quinta-feira Santa nem Quarta-feira de Cinzas
-- como dias sem expediente, e Corpus Christi e Nossa Senhora dos Navegantes (asterisco nos atos) são feriados municipais de
-- Porto Alegre: ficam em comarca e ainda não entram na conta. Nas comarcas do interior também não há expediente nos feriados
-- definidos em lei municipal (não listados aqui). Pontos facultativos do Executivo não obrigam o Judiciário.
-- Revolução Farroupilha (20/09) é feriado forense no TJRS. O recesso de fim de ano é regulado à parte; vale a suspensão
-- geral de 20/12 a 20/01 (CPC, art. 220).
INSERT INTO calendarios_forenses (tribunal, comarca, data, tipo, descricao, base_legal, fonte_url, conferido_em) VALUES
  ('tjrs', NULL, '2026-01-01', 'feriado', 'Confraternização Universal', 'Ato 05/2025 - Órgão Especial (assinado em 21/10/2025)', 'https://www.tjrs.jus.br/static/2025/10/Ato_05_2025_OE-Feriados-2026.pdf', '2026-12-07'),
  ('tjrs', NULL, '2026-02-16', 'feriado', 'Carnaval', 'Ato 05/2025 - Órgão Especial (assinado em 21/10/2025)', 'https://www.tjrs.jus.br/static/2025/10/Ato_05_2025_OE-Feriados-2026.pdf', '2026-12-07'),
  ('tjrs', NULL, '2026-02-17', 'feriado', 'Carnaval', 'Ato 05/2025 - Órgão Especial (assinado em 21/10/2025)', 'https://www.tjrs.jus.br/static/2025/10/Ato_05_2025_OE-Feriados-2026.pdf', '2026-12-07'),
  ('tjrs', NULL, '2026-04-03', 'feriado', 'Sexta-Feira Santa', 'Ato 05/2025 - Órgão Especial (assinado em 21/10/2025)', 'https://www.tjrs.jus.br/static/2025/10/Ato_05_2025_OE-Feriados-2026.pdf', '2026-12-07'),
  ('tjrs', NULL, '2026-04-05', 'feriado', 'Páscoa', 'Ato 05/2025 - Órgão Especial (assinado em 21/10/2025)', 'https://www.tjrs.jus.br/static/2025/10/Ato_05_2025_OE-Feriados-2026.pdf', '2026-12-07'),
  ('tjrs', NULL, '2026-04-21', 'feriado', 'Tiradentes', 'Ato 05/2025 - Órgão Especial (assinado em 21/10/2025)', 'https://www.tjrs.jus.br/static/2025/10/Ato_05_2025_OE-Feriados-2026.pdf', '2026-12-07'),
  ('tjrs', NULL, '2026-05-01', 'feriado', 'Dia do Trabalho', 'Ato 05/2025 - Órgão Especial (assinado em 21/10/2025)', 'https://www.tjrs.jus.br/static/2025/10/Ato_05_2025_OE-Feriados-2026.pdf', '2026-12-07'),
  ('tjrs', NULL, '2026-09-07', 'feriado', 'Independência do Brasil', 'Ato 05/2025 - Órgão Especial (assinado em 21/10/2025)', 'https://www.tjrs.jus.br/static/2025/10/Ato_05_2025_OE-Feriados-2026.pdf', '2026-12-07'),
  ('tjrs', NULL, '2026-09-20', 'feriado', 'Revolução Farroupilha', 'Ato 05/2025 - Órgão Especial (assinado em 21/10/2025)', 'https://www.tjrs.jus.br/static/2025/10/Ato_05_2025_OE-Feriados-2026.pdf', '2026-12-07'),
  ('tjrs', NULL, '2026-10-12', 'feriado', 'Nossa Senhora Aparecida', 'Ato 05/2025 - Órgão Especial (assinado em 21/10/2025)', 'https://www.tjrs.jus.br/static/2025/10/Ato_05_2025_OE-Feriados-2026.pdf', '2026-12-07'),
  ('tjrs', NULL, '2026-11-02', 'feriado', 'Finados', 'Ato 05/2025 - Órgão Especial (assinado em 21/10/2025)', 'https://www.tjrs.jus.br/static/2025/10/Ato_05_2025_OE-Feriados-2026.pdf', '2026-12-07'),
  ('tjrs', NULL, '2026-11-15', 'feriado', 'Proclamação da República', 'Ato 05/2025 - Órgão Especial (assinado em 21/10/2025)', 'https://www.tjrs.jus.br/static/2025/10/Ato_05_2025_OE-Feriados-2026.pdf', '2026-12-07'),
  ('tjrs', NULL, '2026-11-20', 'feriado', 'Dia Nacional de Zumbi e da Consciência Negra', 'Ato 05/2025 - Órgão Especial (assinado em 21/10/2025)', 'https://www.tjrs.jus.br/static/2025/10/Ato_05_2025_OE-Feriados-2026.pdf', '2026-12-07'),
  ('tjrs', NULL, '2026-12-08', 'feriado', 'Dia da Justiça', 'Ato 05/2025 - Órgão Especial (assinado em 21/10/2025)', 'https://www.tjrs.jus.br/static/2025/10/Ato_05_2025_OE-Feriados-2026.pdf', '2026-12-07'),
  ('tjrs', NULL, '2026-12-25', 'feriado', 'Natal', 'Ato 05/2025 - Órgão Especial (assinado em 21/10/2025)', 'https://www.tjrs.jus.br/static/2025/10/Ato_05_2025_OE-Feriados-2026.pdf', '2026-12-07'),
  ('tjrs', 'Porto Alegre', '2026-02-02', 'feriado', 'Nossa Senhora dos Navegantes (feriado municipal de Porto Alegre)', 'Ato 05/2025 - Órgão Especial (assinado em 21/10/2025)', 'https://www.tjrs.jus.br/static/2025/10/Ato_05_2025_OE-Feriados-2026.pdf', '2026-12-07'),
  ('tjrs', 'Porto Alegre', '2026-06-04', 'feriado', 'Corpus Christi (feriado municipal de Porto Alegre; no interior só onde houver lei municipal)', 'Ato 05/2025 - Órgão Especial (assinado em 21/10/2025)', 'https://www.tjrs.jus.br/static/2025/10/Ato_05_2025_OE-Feriados-2026.pdf', '2026-12-07'),
  ('tjrs', NULL, '2027-01-01', 'feriado', 'Confraternização Universal', 'Ato 06/2026 - Órgão Especial (assinado em 01/10/2026; DJe 02/10/2026)', 'https://www.tjrs.jus.br/static/2026/10/SEI_10087781_Ato_06_2026___ORGAO_ESPECIAL.pdf', '2026-12-07'),
  ('tjrs', NULL, '2027-02-08', 'feriado', 'Carnaval', 'Ato 06/2026 - Órgão Especial (assinado em 01/10/2026; DJe 02/10/2026)', 'https://www.tjrs.jus.br/static/2026/10/SEI_10087781_Ato_06_2026___ORGAO_ESPECIAL.pdf', '2026-12-07'),
  ('tjrs', NULL, '2027-02-09', 'feriado', 'Carnaval', 'Ato 06/2026 - Órgão Especial (assinado em 01/10/2026; DJe 02/10/2026)', 'https://www.tjrs.jus.br/static/2026/10/SEI_10087781_Ato_06_2026___ORGAO_ESPECIAL.pdf', '2026-12-07'),
  ('tjrs', NULL, '2027-03-26', 'feriado', 'Sexta-Feira Santa', 'Ato 06/2026 - Órgão Especial (assinado em 01/10/2026; DJe 02/10/2026)', 'https://www.tjrs.jus.br/static/2026/10/SEI_10087781_Ato_06_2026___ORGAO_ESPECIAL.pdf', '2026-12-07'),
  ('tjrs', NULL, '2027-03-28', 'feriado', 'Páscoa', 'Ato 06/2026 - Órgão Especial (assinado em 01/10/2026; DJe 02/10/2026)', 'https://www.tjrs.jus.br/static/2026/10/SEI_10087781_Ato_06_2026___ORGAO_ESPECIAL.pdf', '2026-12-07'),
  ('tjrs', NULL, '2027-04-21', 'feriado', 'Tiradentes', 'Ato 06/2026 - Órgão Especial (assinado em 01/10/2026; DJe 02/10/2026)', 'https://www.tjrs.jus.br/static/2026/10/SEI_10087781_Ato_06_2026___ORGAO_ESPECIAL.pdf', '2026-12-07'),
  ('tjrs', NULL, '2027-05-01', 'feriado', 'Dia do Trabalho', 'Ato 06/2026 - Órgão Especial (assinado em 01/10/2026; DJe 02/10/2026)', 'https://www.tjrs.jus.br/static/2026/10/SEI_10087781_Ato_06_2026___ORGAO_ESPECIAL.pdf', '2026-12-07'),
  ('tjrs', NULL, '2027-09-07', 'feriado', 'Independência do Brasil', 'Ato 06/2026 - Órgão Especial (assinado em 01/10/2026; DJe 02/10/2026)', 'https://www.tjrs.jus.br/static/2026/10/SEI_10087781_Ato_06_2026___ORGAO_ESPECIAL.pdf', '2026-12-07'),
  ('tjrs', NULL, '2027-09-20', 'feriado', 'Revolução Farroupilha', 'Ato 06/2026 - Órgão Especial (assinado em 01/10/2026; DJe 02/10/2026)', 'https://www.tjrs.jus.br/static/2026/10/SEI_10087781_Ato_06_2026___ORGAO_ESPECIAL.pdf', '2026-12-07'),
  ('tjrs', NULL, '2027-10-12', 'feriado', 'Nossa Senhora Aparecida', 'Ato 06/2026 - Órgão Especial (assinado em 01/10/2026; DJe 02/10/2026)', 'https://www.tjrs.jus.br/static/2026/10/SEI_10087781_Ato_06_2026___ORGAO_ESPECIAL.pdf', '2026-12-07'),
  ('tjrs', NULL, '2027-11-02', 'feriado', 'Finados', 'Ato 06/2026 - Órgão Especial (assinado em 01/10/2026; DJe 02/10/2026)', 'https://www.tjrs.jus.br/static/2026/10/SEI_10087781_Ato_06_2026___ORGAO_ESPECIAL.pdf', '2026-12-07'),
  ('tjrs', NULL, '2027-11-15', 'feriado', 'Proclamação da República', 'Ato 06/2026 - Órgão Especial (assinado em 01/10/2026; DJe 02/10/2026)', 'https://www.tjrs.jus.br/static/2026/10/SEI_10087781_Ato_06_2026___ORGAO_ESPECIAL.pdf', '2026-12-07'),
  ('tjrs', NULL, '2027-11-20', 'feriado', 'Dia Nacional de Zumbi e da Consciência Negra', 'Ato 06/2026 - Órgão Especial (assinado em 01/10/2026; DJe 02/10/2026)', 'https://www.tjrs.jus.br/static/2026/10/SEI_10087781_Ato_06_2026___ORGAO_ESPECIAL.pdf', '2026-12-07'),
  ('tjrs', NULL, '2027-12-08', 'feriado', 'Dia da Justiça', 'Ato 06/2026 - Órgão Especial (assinado em 01/10/2026; DJe 02/10/2026)', 'https://www.tjrs.jus.br/static/2026/10/SEI_10087781_Ato_06_2026___ORGAO_ESPECIAL.pdf', '2026-12-07'),
  ('tjrs', NULL, '2027-12-25', 'feriado', 'Natal', 'Ato 06/2026 - Órgão Especial (assinado em 01/10/2026; DJe 02/10/2026)', 'https://www.tjrs.jus.br/static/2026/10/SEI_10087781_Ato_06_2026___ORGAO_ESPECIAL.pdf', '2026-12-07'),
  ('tjrs', 'Porto Alegre', '2027-02-02', 'feriado', 'Nossa Senhora dos Navegantes (feriado municipal de Porto Alegre)', 'Ato 06/2026 - Órgão Especial (assinado em 01/10/2026; DJe 02/10/2026)', 'https://www.tjrs.jus.br/static/2026/10/SEI_10087781_Ato_06_2026___ORGAO_ESPECIAL.pdf', '2026-12-07'),
  ('tjrs', 'Porto Alegre', '2027-05-27', 'feriado', 'Corpus Christi (feriado municipal de Porto Alegre; no interior só onde houver lei municipal)', 'Ato 06/2026 - Órgão Especial (assinado em 01/10/2026; DJe 02/10/2026)', 'https://www.tjrs.jus.br/static/2026/10/SEI_10087781_Ato_06_2026___ORGAO_ESPECIAL.pdf', '2026-12-07');
INSERT INTO schema_migracoes (versao) VALUES ('016_calendario_tjrs_2026_2027.sql');

-- api/migracoes/017_calendarios_tjpe_tjdft_2027.sql
-- Calendários forenses oficiais de 2027 já publicados: TJPE (Ato 1.502/2026) e TJDFT (Portaria Conjunta 85/2026).
-- Os demais tribunais cadastrados ainda não tinham o calendário de 2027 em 07/12/2026 (ver api/README.md).
-- TJPE: o ato foi lido no PDF oficial. TJDFT: as datas vêm da tabela "Próximo Ano" do site do tribunal; a Portaria Conjunta
--       85/2026 (SEI) não foi aberta, só o resumo oficial do TJDFT (pontos facultativos em 28/05, 06/09, 11/10 e 29/10).
INSERT INTO calendarios_forenses (tribunal, comarca, data, tipo, descricao, base_legal, fonte_url, conferido_em) VALUES
  ('tjpe', NULL, '2027-01-01', 'feriado', 'Confraternização Universal', 'Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-02-08', 'feriado', 'Carnaval', 'Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-02-09', 'feriado', 'Carnaval', 'Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-02-10', 'feriado', 'Quarta-Feira de Cinzas', 'Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-03-06', 'feriado', 'Data Magna de Pernambuco', 'Lei Estadual 16.241/2017; Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-03-25', 'feriado', 'Semana Santa (Quinta-feira Santa)', 'Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-03-26', 'feriado', 'Semana Santa (Paixão de Cristo)', 'Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-03-28', 'feriado', 'Páscoa', 'Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-04-21', 'feriado', 'Tiradentes', 'Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-05-01', 'feriado', 'Dia do Trabalho', 'Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-05-28', 'feriado', 'Corpus Christi (transferido de 27/05)', 'Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-06-24', 'feriado', 'São João', 'Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-08-09', 'feriado', 'Dia dos Cursos Jurídicos (antecipado de 11/08)', 'art. 94 do COJE (LC 100/2007); Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-09-07', 'feriado', 'Independência do Brasil', 'Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-10-12', 'feriado', 'Nossa Senhora Aparecida', 'Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-10-29', 'feriado', 'Dia do Servidor Público (transferido de 28/10)', 'Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-11-02', 'feriado', 'Finados', 'Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-11-15', 'feriado', 'Proclamação da República', 'Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-11-20', 'feriado', 'Dia Nacional de Zumbi e da Consciência Negra', 'Lei Federal 14.759/2023; Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-12-08', 'feriado', 'Nossa Senhora da Conceição e Dia da Justiça', 'Decreto-Lei 8.292/1945 c/c Lei 1.408/1951, art. 5º; Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-12-25', 'feriado', 'Natal', 'Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-01-02', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-01-03', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-01-04', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-01-05', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-01-06', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-06-23', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-06-25', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-06-26', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-06-27', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-06-28', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-06-29', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-06-30', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-12-20', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-12-21', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-12-22', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-12-23', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-12-24', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-12-26', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-12-27', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-12-28', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-12-29', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-12-30', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-12-31', 'recesso', 'Feriado forense (recesso)', 'art. 94 do COJE (LC 100/2007), Resolução TJPE 520/2024; Ato 1.502/2026 (DJe 199/2026, de 24/09/2026)', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', NULL, '2027-11-01', 'expediente_suspenso', 'Sem expediente (jornada compensada depois)', 'Ato 1.502/2026 (DJe 199/2026, de 24/09/2026), art. 4º', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjpe', 'Recife', '2027-07-16', 'feriado', 'Nossa Senhora do Carmo (feriado municipal do Recife)', 'Ato 1.502/2026 (DJe 199/2026, de 24/09/2026), art. 2º', 'https://portal.tjpe.jus.br/documents/d/portal/ato_n-1502-2026-pdf-1', '2026-12-07'),
  ('tjdft', NULL, '2027-01-01', 'feriado', 'Confraternização Universal', 'Portaria Conjunta 85/2026 (24/11/2026)', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-01-02', 'recesso', 'Recesso Forense', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-01-03', 'recesso', 'Recesso Forense', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-01-04', 'recesso', 'Recesso Forense', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-01-05', 'recesso', 'Recesso Forense', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-01-06', 'recesso', 'Recesso Forense', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-02-08', 'feriado', 'Feriado forense (Carnaval e Quarta-Feira de Cinzas)', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-02-09', 'feriado', 'Feriado forense (Carnaval e Quarta-Feira de Cinzas)', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-02-10', 'feriado', 'Feriado forense (Carnaval e Quarta-Feira de Cinzas)', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-03-24', 'feriado', 'Semana Santa', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-03-25', 'feriado', 'Semana Santa', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-03-26', 'feriado', 'Semana Santa', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-03-27', 'feriado', 'Semana Santa', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-03-28', 'feriado', 'Semana Santa', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-04-21', 'feriado', 'Tiradentes', 'Lei 662/1949', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-05-01', 'feriado', 'Dia Mundial do Trabalho', 'art. 1º da Lei 662/1949', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-05-27', 'feriado', 'Corpus Christi', NULL, 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-05-28', 'ponto_facultativo', 'Ponto facultativo', 'Portaria Conjunta 85/2026 (24/11/2026)', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-09-06', 'ponto_facultativo', 'Ponto facultativo', 'Portaria Conjunta 85/2026 (24/11/2026)', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-10-11', 'ponto_facultativo', 'Ponto facultativo', 'Portaria Conjunta 85/2026 (24/11/2026)', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-08-11', 'feriado', 'Feriado forense', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-09-07', 'feriado', 'Independência do Brasil', 'art. 1º da Lei 662/1949', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-10-12', 'feriado', 'Nossa Senhora Aparecida', 'art. 1º da Lei 6.802/1980', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-10-29', 'ponto_facultativo', 'Dia do Servidor Público (transferido de 28/10)', 'Lei 8.112/1990 e Portaria Conjunta 85/2026 (24/11/2026)', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-11-01', 'feriado', 'Feriado forense (Finados)', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-11-02', 'feriado', 'Feriado forense (Finados)', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-11-15', 'feriado', 'Proclamação da República', 'art. 1º da Lei 662/1949', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-11-20', 'feriado', 'Dia Nacional de Zumbi e da Consciência Negra', 'Lei 14.759/2023', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-12-08', 'feriado', 'Feriado forense (Dia da Justiça)', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-12-20', 'recesso', 'Recesso Forense', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-12-21', 'recesso', 'Recesso Forense', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-12-22', 'recesso', 'Recesso Forense', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-12-23', 'recesso', 'Recesso Forense', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-12-26', 'recesso', 'Recesso Forense', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-12-27', 'recesso', 'Recesso Forense', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-12-28', 'recesso', 'Recesso Forense', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-12-29', 'recesso', 'Recesso Forense', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-12-30', 'recesso', 'Recesso Forense', 'art. 60 da Lei 11.697/2008', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-12-24', 'feriado', 'Véspera de Natal', NULL, 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-12-25', 'feriado', 'Natal', 'art. 1º da Lei 662/1949', 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07'),
  ('tjdft', NULL, '2027-12-31', 'feriado', 'Véspera de Ano Novo', NULL, 'https://www.tjdft.jus.br/feriados-e-expedientes-suspensos?ano=next', '2026-12-07');
INSERT INTO schema_migracoes (versao) VALUES ('017_calendarios_tjpe_tjdft_2027.sql');

-- api/migracoes/018_coletor_token.sql
-- Coletor do token (certificado A3 no token USB, ou A1 instalado no Windows): um programa pequeno roda no computador
-- do advogado, onde o token está plugado, e faz a conexão com o MNI do PJe usando o certificado de lá. O Rito monta
-- as consultas e lê as respostas; a chave do certificado nunca sai do token.
--
-- Fluxo: o advogado pareia o computador (token de API com escopo "coletor", que só usa /api/coletor/agente/*),
-- aperta "Testar" ou "Coletar" no Rito, o coletor busca a tarefa, executa e devolve cada resultado. Tudo fica no log.

-- o escopo novo dos tokens de API
ALTER TABLE tokens_api DROP CONSTRAINT IF EXISTS tokens_api_escopo_check;
ALTER TABLE tokens_api ADD CONSTRAINT tokens_api_escopo_check CHECK (escopo IN ('leitura', 'escrita', 'coletor'));

-- cada computador pareado (um por token)
CREATE TABLE coletores (
  id               serial PRIMARY KEY,
  conta_id         integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  usuario_id       integer NOT NULL,
  token_id         integer NOT NULL UNIQUE REFERENCES tokens_api(id) ON DELETE CASCADE,
  nome             text NOT NULL,
  maquina          text,
  versao           text,
  certificado      jsonb,                  -- titular, CPF, emissor, validade, impressão (nunca a chave)
  ultimo_contato   timestamptz,
  revogado_em      timestamptz,
  criado_em        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE CASCADE
);

-- endereço do MNI de cada tribunal para o coletor (sem senha: quem autentica é o certificado do token)
CREATE TABLE coletor_tribunais (
  id          serial PRIMARY KEY,
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  usuario_id  integer NOT NULL,
  tribunal    text NOT NULL,
  endpoint    text NOT NULL,
  cpf         text,                        -- vazio: usa o CPF do certificado
  criado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, usuario_id, tribunal),
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE CASCADE
);

-- cada pedido de teste ou de coleta
CREATE TABLE coletas (
  id             serial PRIMARY KEY,
  conta_id       integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  usuario_id     integer NOT NULL,
  coletor_id     integer,
  tipo           text NOT NULL CHECK (tipo IN ('teste', 'coleta')),
  status         text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'andamento', 'concluida', 'erro', 'cancelada')),
  total          integer NOT NULL DEFAULT 0,
  ok             integer NOT NULL DEFAULT 0,
  falhas         integer NOT NULL DEFAULT 0,
  resumo         text,
  criado_em      timestamptz NOT NULL DEFAULT now(),
  iniciado_em    timestamptz,
  atualizado_em  timestamptz NOT NULL DEFAULT now(),
  concluido_em   timestamptz,
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE CASCADE
);
CREATE INDEX coletas_fila ON coletas (conta_id, usuario_id, status, id);

-- os processos de uma coleta
CREATE TABLE coleta_itens (
  id           serial PRIMARY KEY,
  conta_id     integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  coleta_id    integer NOT NULL,
  processo_id  integer NOT NULL,
  tribunal     text NOT NULL,
  status       text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'ok', 'erro')),
  erro         text,
  duracao_ms   integer,
  concluido_em timestamptz,
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, coleta_id) REFERENCES coletas (conta_id, id) ON DELETE CASCADE
);
CREATE INDEX coleta_itens_coleta ON coleta_itens (conta_id, coleta_id);

-- o registro (log) de cada passo: do servidor e do coletor
CREATE TABLE coleta_log (
  id           bigserial PRIMARY KEY,
  conta_id     integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  coleta_id    integer,
  coletor_id   integer,
  usuario_id   integer,
  processo_id  integer,
  nivel        text NOT NULL CHECK (nivel IN ('info', 'ok', 'aviso', 'erro')),
  origem       text NOT NULL CHECK (origem IN ('servidor', 'coletor')),
  mensagem     text NOT NULL,
  em           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX coleta_log_conta ON coleta_log (conta_id, id DESC);
CREATE INDEX coleta_log_coleta ON coleta_log (conta_id, coleta_id, id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['coletores', 'coletor_tribunais', 'coletas', 'coleta_itens', 'coleta_log'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
  END LOOP;
END $$;
INSERT INTO schema_migracoes (versao) VALUES ('018_coletor_token.sql');

-- api/migracoes/019_coleta_no_site.sql
-- Coleta direto no site, sem baixar nada: usa a credencial do PJe do advogado já guardada (CPF + senha e/ou
-- certificado A1, cifrados). O Rito Coletor continua para o token A3, cuja chave não sai do computador.
ALTER TABLE coletas ADD COLUMN modo text NOT NULL DEFAULT 'coletor' CHECK (modo IN ('coletor', 'servidor'));
INSERT INTO schema_migracoes (versao) VALUES ('019_coleta_no_site.sql');

-- api/migracoes/020_validacoes_token.sql
-- Validação dos tokens: ao fim de cada teste ou coleta (pelo site ou pelo Rito Coletor), o relatório completo fica
-- salvo automaticamente (pedido, certificado sem a chave, computador, cada processo, cada linha do registro e o detalhe
-- técnico dos erros, com CPF/CNPJ mascarados), para conferir depois ou mandar a quem está ajudando a validar.
ALTER TABLE coleta_itens ADD COLUMN detalhe jsonb;     -- HTTP, tipo e trecho da resposta do tribunal quando dá erro

CREATE TABLE validacoes_token (
  id          serial PRIMARY KEY,
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  usuario_id  integer NOT NULL,
  coleta_id   integer NOT NULL,
  tipo        text NOT NULL,
  modo        text NOT NULL,
  ok          boolean NOT NULL,
  resumo      text,
  relatorio   jsonb NOT NULL,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, coleta_id),
  FOREIGN KEY (conta_id, coleta_id) REFERENCES coletas (conta_id, id) ON DELETE CASCADE
);
CREATE INDEX validacoes_token_conta ON validacoes_token (conta_id, id DESC);
ALTER TABLE validacoes_token ENABLE ROW LEVEL SECURITY;
ALTER TABLE validacoes_token FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON validacoes_token USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());
INSERT INTO schema_migracoes (versao) VALUES ('020_validacoes_token.sql');

-- api/migracoes/021_tribunais_sistemas.sql
-- Tribunal e sistema como dado: o mapa "tribunal → sistema eletrônico" muda (migrações para o eproc em andamento),
-- então fica numa tabela editável, com a data da última conferência e a fonte, em vez de espalhado no código.
-- É a mesma para todos os escritórios (sem RLS): a aplicação só lê; quem mantém edita por migração ou SQL com o papel
-- dono das tabelas, sempre atualizando conferido_em e fonte.
CREATE TABLE tribunais_sistemas (
  sigla         text PRIMARY KEY,                   -- índice do DataJud: tjsp, trf4, trt2...
  nome          text NOT NULL,
  uf            text,                               -- vazio para tribunal com sede em mais de uma UF ou nacional
  segmento      text NOT NULL CHECK (segmento IN ('estadual', 'federal', 'trabalho', 'eleitoral', 'militar', 'superior')),
  sistemas      text[] NOT NULL DEFAULT '{}',       -- pje, eproc, esaj, projudi, outro (o principal primeiro)
  mni_pje       boolean NOT NULL DEFAULT false,     -- o Rito consegue consultar pelo MNI do PJe com a credencial do advogado
  fuso_mni      text NOT NULL DEFAULT '-03:00' CHECK (fuso_mni ~ '^[+-](0\d|1[0-4]):[0-5]\d$'),  -- fuso do dataHora no MNI
  observacao    text,
  fonte         text,                               -- URL de onde a informação foi conferida
  conferido_em  date                                -- vazio: ainda não conferido
);

-- Carga inicial: pesquisa de 07/12/2026 em fontes oficiais (tribunais, CNJ, CSJT) e, quando indicado, imprensa.
-- conferido_em vazio = não reverificado em fonte oficial nesta pesquisa (confirme antes de confiar).
-- mni_pje: o tribunal usa PJe (onde o MNI aceita a credencial do advogado; alguns, como o TJMA, pedem credenciamento).
-- Fora do PJe (e-SAJ, eproc, Projudi) não há MNI com credencial individual de advogado: só credenciamento
-- institucional, quase sempre de órgão público. Para esses, o Rito usa DJEN e DataJud.
INSERT INTO tribunais_sistemas (sigla, nome, uf, segmento, sistemas, mni_pje, observacao, fonte, conferido_em) VALUES
('tjac', 'Tribunal de Justiça do Acre', 'AC', 'estadual', '{eproc,esaj}', false, 'Migração do acervo do e-SAJ para o eproc até o fim de 2026.', 'https://webdev.tjac.jus.br/wp-content/uploads/2026/02/ATA-COPDI-21-01-2026.pdf', '2026-12-07'),
('tjal', 'Tribunal de Justiça de Alagoas', 'AL', 'estadual', '{esaj,eproc}', false, 'eproc implantado aos poucos; e-SAJ ao menos até o fim de 2026.', 'https://diati.tjal.jus.br/wp-content/uploads/2025/DFD-SOFTPLAN.pdf', '2026-12-07'),
('tjam', 'Tribunal de Justiça do Amazonas', 'AM', 'estadual', '{projudi,esaj}', false, 'Migração do SAJ para o Projudi concluída; e-SAJ residual; eproc em estudo.', 'https://www.tjam.jus.br/index.php/menu/sala-de-imprensa/16504-tjam-conclui-migracao-do-sistema-saj-para-o-projudi-com-nove-meses-de-antecedencia', '2026-12-07'),
('tjap', 'Tribunal de Justiça do Amapá', 'AP', 'estadual', '{outro,pje}', true, 'Sistema próprio (Tucujuris); PJe em parte (ex.: Turma Recursal).', 'https://www.cnj.jus.br/pje-amapa-oficializa-adesao-ao-processo-judicial-eletronico/', '2026-12-07'),
('tjba', 'Tribunal de Justiça da Bahia', 'BA', 'estadual', '{pje,eproc}', true, 'eproc em piloto desde 11/11/2025. Uso atual do Projudi não confirmado.', 'https://www.tjba.jus.br/portaleproc/cronograma/', '2026-12-07'),
('tjce', 'Tribunal de Justiça do Ceará', 'CE', 'estadual', '{pje,esaj}', true, 'Migração do SAJ para o PJe em ciclos; criminal em 2026.', 'https://www.tjce.jus.br/?p=804602', '2026-12-07'),
('tjdft', 'Tribunal de Justiça do Distrito Federal e dos Territórios', 'DF', 'estadual', '{pje}', true, 'Não reverificado.', NULL, NULL),
('tjes', 'Tribunal de Justiça do Espírito Santo', 'ES', 'estadual', '{pje}', true, 'Acordo com o TRF4 para o eproc (2025), sem cronograma.', 'https://www.tjes.jus.br/?p=195445', '2026-12-07'),
('tjgo', 'Tribunal de Justiça de Goiás', 'GO', 'estadual', '{projudi,outro}', false, 'Projudi e PJD (2º grau) em unificação.', 'https://docs.tjgo.jus.br/institucional/departamentos/sge/comissoes/CGTIC/ATA_CGTIC_19042024.pdf', '2026-12-07'),
('tjma', 'Tribunal de Justiça do Maranhão', 'MA', 'estadual', '{pje}', true, 'Consulta automatizada pelo MNI pede credenciamento por ofício.', 'https://www.tjma.jus.br/midia/tecnologia/pagina/hotsite/509869/acesso-automatizado', '2026-12-07'),
('tjmg', 'Tribunal de Justiça de Minas Gerais', 'MG', 'estadual', '{eproc,pje}', true, 'eproc cível concluído em 25/5/2026; acervo do PJe migra até 04/2027; criminal a partir de 04/2027.', 'https://www.tjmg.jus.br/portal-tjmg/noticias/judiciario-mineiro-conclui-implantacao-do-eproc-civel.htm', '2026-12-07'),
('tjms', 'Tribunal de Justiça de Mato Grosso do Sul', 'MS', 'estadual', '{eproc,esaj}', false, 'eproc desde 11/2025; cível em todas as comarcas (imprensa).', 'https://midiamax.com.br/politica/transparencia/2026/tjms-conclui-implantacao-novo-sistema-processual-11-meses/', '2026-12-07'),
('tjmt', 'Tribunal de Justiça de Mato Grosso', 'MT', 'estadual', '{pje}', true, 'WSDL do MNI conferido em 07/12/2026.', 'https://www.tjmt.jus.br/noticias/2022/3/judiciario-mato-grosso-mais-um-passo-rumo-a-plataforma-unica-processos', '2026-12-07'),
('tjpa', 'Tribunal de Justiça do Pará', 'PA', 'estadual', '{pje}', true, 'Não reverificado.', NULL, NULL),
('tjpb', 'Tribunal de Justiça da Paraíba', 'PB', 'estadual', '{pje}', true, 'Não reverificado.', NULL, NULL),
('tjpe', 'Tribunal de Justiça de Pernambuco', 'PE', 'estadual', '{pje}', true, 'Não reverificado.', 'https://www.cnj.jus.br/tjpe-conclui-migracao-do-pje-do-1o-grau-para-nuvem/', NULL),
('tjpi', 'Tribunal de Justiça do Piauí', 'PI', 'estadual', '{pje}', true, 'Não reverificado.', NULL, NULL),
('tjpr', 'Tribunal de Justiça do Paraná', 'PR', 'estadual', '{projudi,eproc}', false, 'Adesão ao eproc em 17/10/2025; Projudi vedado para ações novas nas unidades já no eproc. MNI do Projudi (SCMPP) só com adesão formal e só processos públicos.', 'https://www.cnj.jus.br/com-apoio-do-cnj-tribunal-de-justica-do-parana-adere-a-novo-sistema-processual-eletronico/', '2026-12-07'),
('tjrj', 'Tribunal de Justiça do Rio de Janeiro', 'RJ', 'estadual', '{eproc,outro,pje}', true, 'eproc desde 30/9/2024; DCP legado; Juizados e Criminal replanejados (Aviso 38/2026).', 'https://www.tjrj.jus.br/noticias/noticia/-/visualizar-conteudo/5111210/405729231', '2026-12-07'),
('tjrn', 'Tribunal de Justiça do Rio Grande do Norte', 'RN', 'estadual', '{pje}', true, 'Não reverificado.', NULL, NULL),
('tjro', 'Tribunal de Justiça de Rondônia', 'RO', 'estadual', '{pje}', true, 'Projudi descontinuado.', 'https://www.cnj.jus.br/projudi-desativado-corregedoria-autoriza-descontinuidade-do-sistema/', '2026-12-07'),
('tjrr', 'Tribunal de Justiça de Roraima', 'RR', 'estadual', '{projudi}', false, 'Projudi em uso em 2025; migração para o PJe não confirmada.', 'https://tjrr.jus.br/images/sti/docspdf/Manual_para_DJEN_e_DJE.pdf', '2026-12-07'),
('tjrs', 'Tribunal de Justiça do Rio Grande do Sul', 'RS', 'estadual', '{eproc}', false, NULL, 'https://www.tjrs.jus.br/novo/eproc/duvidas-frequentes/', '2026-12-07'),
('tjsc', 'Tribunal de Justiça de Santa Catarina', 'SC', 'estadual', '{eproc}', false, 'e-SAJ descontinuado em 07/08/2023. MNI do eproc só para procuradorias cadastradas.', 'https://www.tjsc.jus.br/web/processo-eletronico-eproc/perguntas-frequentes', '2026-12-07'),
('tjse', 'Tribunal de Justiça de Sergipe', 'SE', 'estadual', '{outro}', false, 'Sistema próprio; aderiu ao eproc, sem cronograma localizado.', 'https://www.tjmg.jus.br/portal-tjmg/noticias/quatro-tribunais-de-justica-do-pais-passarao-a-usar-o-sistema-eproc.htm', '2026-12-07'),
('tjsp', 'Tribunal de Justiça de São Paulo', 'SP', 'estadual', '{esaj,eproc}', false, 'Migração do e-SAJ para o eproc desde 31/3/2025, em 8 ciclos (datas dos ciclos 3 a 8 não confirmadas); execução criminal vai para o SEEU.', 'https://www.tjsp.jus.br/eproc?aba=Cronograma', '2026-12-07'),
('tjto', 'Tribunal de Justiça do Tocantins', 'TO', 'estadual', '{eproc}', false, NULL, 'https://www.revistas.unisinos.br/index.php/rden/article/download/27202/60749882/60802659', '2026-12-07'),
('trf1', 'Tribunal Regional Federal da 1ª Região', NULL, 'federal', '{pje}', true, 'Não reverificado em fonte oficial.', 'https://www.trf1.jus.br/trf1/pje/perguntas-frequentes', NULL),
('trf2', 'Tribunal Regional Federal da 2ª Região', NULL, 'federal', '{eproc}', false, NULL, 'https://www.trf2.jus.br/trf2/artigo/coport/cadastramento-de-advogados', '2026-12-07'),
('trf3', 'Tribunal Regional Federal da 3ª Região', NULL, 'federal', '{pje}', true, 'Não reverificado.', 'https://www.trf3.jus.br/pje/acesso-ao-sistema', NULL),
('trf4', 'Tribunal Regional Federal da 4ª Região', NULL, 'federal', '{eproc}', false, 'Origem do eproc.', 'https://www.trf4.jus.br/eproc', '2026-12-07'),
('trf5', 'Tribunal Regional Federal da 5ª Região', NULL, 'federal', '{pje}', true, 'Não reverificado.', 'https://www.trf5.jus.br/index.php/pje?action=acesso-pje', NULL),
('trf6', 'Tribunal Regional Federal da 6ª Região', 'MG', 'federal', '{eproc,pje}', true, 'PJe legado só para consulta.', 'https://portal.trf6.jus.br/consulta-eproc/', '2026-12-07'),
('stj', 'Superior Tribunal de Justiça', NULL, 'superior', '{outro}', false, 'Central do Processo Eletrônico (CPE).', 'https://www.stj.jus.br/sites/portalp/Processos/peticionamento', '2026-12-07'),
('stf', 'Supremo Tribunal Federal', NULL, 'superior', '{outro}', false, 'Peticionamento próprio.', 'https://noticias.stf.jus.br/?p=94122', '2026-12-07'),
('tse', 'Tribunal Superior Eleitoral', NULL, 'eleitoral', '{pje}', true, NULL, 'https://www.cnj.jus.br/pje-sistema-chega-a-todas-as-zonas-eleitorais-do-pais-ate-o-fim-de-2019/', '2026-12-07');

-- Justiça do Trabalho: PJe-JT nas 24 Regiões desde 2012
INSERT INTO tribunais_sistemas (sigla, nome, uf, segmento, sistemas, mni_pje, observacao, fonte, conferido_em)
SELECT 'trt' || n, 'Tribunal Regional do Trabalho da ' || n || 'ª Região', NULL, 'trabalho', '{pje}', true, 'PJe-JT.', 'https://www.csjt.jus.br/web/csjt/historico', DATE '2026-12-07'
FROM generate_series(1, 24) AS n;

-- Justiça Eleitoral: PJe em todas as zonas desde 2019 (índice do DataJud: tre-sp, tre-mg...)
INSERT INTO tribunais_sistemas (sigla, nome, uf, segmento, sistemas, mni_pje, observacao, fonte, conferido_em)
SELECT 'tre-' || lower(uf), 'Tribunal Regional Eleitoral (' || uf || ')', uf, 'eleitoral', '{pje}', true, NULL,
  'https://www.cnj.jus.br/pje-sistema-chega-a-todas-as-zonas-eleitorais-do-pais-ate-o-fim-de-2019/', DATE '2026-12-07'
FROM unnest(ARRAY['AC','AL','AM','AP','BA','CE','DF','ES','GO','MA','MG','MS','MT','PA','PB','PE','PI','PR','RJ','RN','RO','RR','RS','SC','SE','SP','TO']) AS uf;
INSERT INTO schema_migracoes (versao) VALUES ('021_tribunais_sistemas.sql');

-- api/migracoes/022_revisao_seguranca.sql
-- Revisão de segurança e desempenho (dez/2026).

-- 1) Gravar exige ver: em tudo que pende de um processo, o WITH CHECK passa a repetir a regra de visibilidade do
--    USING. Antes, quem só vê "selecionados" conseguia gravar prazo, tarefa, vínculo de cliente etc. apontando para
--    um processo que não pode ver (a FK não passa pela RLS). Rotina do servidor (sem usuário) continua vendo tudo.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['movimentacoes', 'processo_clientes', 'processo_partes', 'processo_documentos'] LOOP
    EXECUTE format('DROP POLICY isolamento ON %I', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual() AND EXISTS (SELECT 1 FROM processos p WHERE p.id = %I.processo_id)) WITH CHECK (conta_id = conta_atual() AND EXISTS (SELECT 1 FROM processos p WHERE p.id = %I.processo_id))', t, t, t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['prazos', 'documentos_pendentes', 'compromissos', 'tarefas', 'termo_aparicoes'] LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = t AND column_name = 'processo_id') THEN
      EXECUTE format('DROP POLICY isolamento ON %I', t);
      EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual() AND (processo_id IS NULL OR EXISTS (SELECT 1 FROM processos p WHERE p.id = %I.processo_id))) WITH CHECK (conta_id = conta_atual() AND (processo_id IS NULL OR EXISTS (SELECT 1 FROM processos p WHERE p.id = %I.processo_id)))', t, t, t);
    END IF;
  END LOOP;
END $$;

-- histórico de prazo segue o prazo (que segue o processo)
DROP POLICY isolamento ON prazos_historico;
CREATE POLICY isolamento ON prazos_historico
  USING (conta_id = conta_atual() AND EXISTS (SELECT 1 FROM prazos z WHERE z.id = prazos_historico.prazo_id))
  WITH CHECK (conta_id = conta_atual() AND EXISTS (SELECT 1 FROM prazos z WHERE z.id = prazos_historico.prazo_id));

-- liberações de processo: cada um vê as próprias e as que concedeu
DROP POLICY isolamento ON processo_acessos;
CREATE POLICY isolamento ON processo_acessos
  -- (sem consultar processos no USING: a política de processos já consulta esta tabela)
  USING (conta_id = conta_atual() AND (ve_todos_processos() OR usuario_id = usuario_atual() OR concedido_por = usuario_atual()))
  -- WITH CHECK não pode consultar processos (o Postgres acusa recursão); a rota de compartilhar confere a visibilidade
  WITH CHECK (conta_id = conta_atual());

-- 2) Coletor do token: computador, endereços, pedidos, registro e validações são do advogado. Quem vê todos os
--    processos (responsável, "todos") enxerga os de todos; ninguém grava em nome de outra pessoa.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['coletores', 'coletor_tribunais', 'coletas', 'validacoes_token'] LOOP
    EXECUTE format('DROP POLICY isolamento ON %I', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual() AND (ve_todos_processos() OR usuario_id = usuario_atual())) WITH CHECK (conta_id = conta_atual() AND (usuario_atual() IS NULL OR usuario_id = usuario_atual()))', t);
  END LOOP;
END $$;
DROP POLICY isolamento ON coleta_itens;
CREATE POLICY isolamento ON coleta_itens
  USING (conta_id = conta_atual() AND EXISTS (SELECT 1 FROM coletas c WHERE c.id = coleta_itens.coleta_id))
  WITH CHECK (conta_id = conta_atual() AND EXISTS (SELECT 1 FROM coletas c WHERE c.id = coleta_itens.coleta_id));
DROP POLICY isolamento ON coleta_log;
CREATE POLICY isolamento ON coleta_log
  USING (conta_id = conta_atual() AND (ve_todos_processos() OR usuario_id = usuario_atual()))
  WITH CHECK (conta_id = conta_atual());

-- um pedido ativo por advogado (dois cliques ao mesmo tempo não criam duas coletas)
CREATE UNIQUE INDEX coletas_uma_ativa ON coletas (conta_id, usuario_id) WHERE status IN ('pendente', 'andamento');

-- 3) Tabelas globais: o app só lê (o src/migrar.js revoga a escrita das marcadas "somente-leitura")
COMMENT ON TABLE tribunais_sistemas IS 'somente-leitura: mapa tribunal → sistema, mantido por migração ou SQL do dono';
COMMENT ON TABLE schema_migracoes IS 'somente-leitura: registro das migrações aplicadas';
COMMENT ON TABLE calendarios_forenses IS 'somente-leitura: calendários forenses oficiais, mantidos por migração';

-- 4) Índices para as consultas por processo e para o ON DELETE das chaves estrangeiras
CREATE INDEX IF NOT EXISTS intimacoes_por_processo ON intimacoes (conta_id, processo_id) WHERE processo_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS intimacoes_por_oab ON intimacoes (conta_id, oab_id) WHERE oab_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS prazos_por_intimacao ON prazos (conta_id, intimacao_id) WHERE intimacao_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS prazos_por_movimentacao ON prazos (conta_id, movimentacao_id) WHERE movimentacao_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS tarefas_por_processo ON tarefas (conta_id, processo_id) WHERE processo_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS compromissos_por_processo ON compromissos (conta_id, processo_id) WHERE processo_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS compromissos_por_cliente ON compromissos (conta_id, cliente_id);
CREATE INDEX IF NOT EXISTS documentos_pendentes_por_cliente ON documentos_pendentes (conta_id, cliente_id);
CREATE INDEX IF NOT EXISTS coleta_itens_por_processo ON coleta_itens (conta_id, processo_id);
CREATE INDEX IF NOT EXISTS termo_aparicoes_por_processo ON termo_aparicoes (conta_id, processo_id) WHERE processo_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS webhook_entregas_por_webhook ON webhook_entregas (conta_id, webhook_id);
CREATE INDEX IF NOT EXISTS prazos_historico_por_prazo ON prazos_historico (conta_id, prazo_id);
-- sessões vencidas são apagadas pela limpeza periódica (src/auth.js)
CREATE INDEX IF NOT EXISTS sessoes_expira ON sessoes (expira_em);
INSERT INTO schema_migracoes (versao) VALUES ('022_revisao_seguranca.sql');

-- api/migracoes/023_leads_consentimento.sql
-- Prova do consentimento do formulário público da landing (LGPD, art. 8º, §2º: cabe ao controlador provar).
-- Só os leads vindos do formulário têm esses campos; os antigos e os cadastrados à mão ficam vazios.
-- O número 023 evita colisão com as migrações 011–022 dos PRs de MNI e calendários.
ALTER TABLE leads ADD COLUMN consentiu_em timestamptz;
ALTER TABLE leads ADD COLUMN politica_versao text;
INSERT INTO schema_migracoes (versao) VALUES ('023_leads_consentimento.sql');

-- api/migracoes/024_editor_pecas.sql
-- Editor de peças (Parte 2): peças, histórico de versões, modelos do escritório e preferências de formatação.
-- O conteúdo é um documento em JSON (blocos e trechos de texto, validado em src/pecas.js): nada de HTML vindo do
-- navegador. A partir dele o Rito monta a tela, o .docx e o PDF, sempre com a formatação ABNT do escritório.

CREATE TABLE pecas (
  id              serial PRIMARY KEY,
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  titulo          text NOT NULL,
  tipo            text NOT NULL DEFAULT 'peticao',
  processo_id     integer,
  cliente_id      integer,
  modelo_id       integer,
  conteudo        jsonb NOT NULL,
  versao          integer NOT NULL DEFAULT 1,      -- salvar exige a versão atual (duas pessoas editando não se sobrescrevem)
  situacao        text NOT NULL DEFAULT 'rascunho' CHECK (situacao IN ('rascunho', 'revisao', 'pronta', 'protocolada', 'arquivada')),
  criado_por      integer,
  atualizado_por  integer,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  atualizado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE SET NULL (processo_id),
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id) ON DELETE SET NULL (cliente_id),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por),
  FOREIGN KEY (conta_id, atualizado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (atualizado_por)
);
CREATE INDEX pecas_lista ON pecas (conta_id, atualizado_em DESC);
CREATE INDEX pecas_processo ON pecas (conta_id, processo_id);

-- cada salvamento guarda a versão anterior (dá para ver e restaurar)
CREATE TABLE pecas_versoes (
  id          serial PRIMARY KEY,
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  peca_id     integer NOT NULL,
  versao      integer NOT NULL,
  titulo      text NOT NULL,
  conteudo    jsonb NOT NULL,
  autor_id    integer,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (peca_id, versao),
  FOREIGN KEY (conta_id, peca_id) REFERENCES pecas (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, autor_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (autor_id)
);

-- modelos criados pelo escritório (os modelos padrão ficam no código: src/pecas-modelos.js)
CREATE TABLE pecas_modelos (
  id          serial PRIMARY KEY,
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  nome        text NOT NULL,
  tipo        text NOT NULL DEFAULT 'peticao',
  descricao   text,
  conteudo    jsonb NOT NULL,
  criado_por  integer,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
ALTER TABLE pecas ADD FOREIGN KEY (conta_id, modelo_id) REFERENCES pecas_modelos (conta_id, id) ON DELETE SET NULL (modelo_id);

-- preferências de formatação do escritório (fonte, margens, timbrado, cidade...)
CREATE TABLE pecas_config (
  conta_id    integer PRIMARY KEY DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  dados       jsonb NOT NULL DEFAULT '{}',
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pecas', 'pecas_versoes', 'pecas_modelos', 'pecas_config'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
CREATE POLICY isolamento ON pecas_modelos USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());
CREATE POLICY isolamento ON pecas_config USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());
-- peça de um processo que a pessoa não vê também some (a regra dos processos fica no banco, migração 008)
CREATE POLICY isolamento ON pecas
  USING (conta_id = conta_atual() AND (processo_id IS NULL OR EXISTS (SELECT 1 FROM processos p WHERE p.id = processo_id)))
  WITH CHECK (conta_id = conta_atual());
CREATE POLICY isolamento ON pecas_versoes
  USING (conta_id = conta_atual() AND EXISTS (SELECT 1 FROM pecas p WHERE p.id = peca_id))
  WITH CHECK (conta_id = conta_atual());
INSERT INTO schema_migracoes (versao) VALUES ('024_editor_pecas.sql');

-- api/migracoes/025_honorarios.sql
-- Honorários (Issue #25): controle do combinado (fixo, parcelado ou êxito) e pagamentos recebidos.
-- Numerada 025 para não colidir com #38 (011–023) nem #47 (024).

CREATE TABLE honorarios (
  id                  serial PRIMARY KEY,
  conta_id            integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  cliente_id          integer NOT NULL,
  processo_id         integer,
  descricao           text NOT NULL,
  modalidade          text NOT NULL DEFAULT 'fixo' CHECK (modalidade IN ('fixo', 'parcelado', 'exito')),
  valor_total_centavos integer NOT NULL CHECK (valor_total_centavos >= 0),
  parcelas            integer NOT NULL DEFAULT 1 CHECK (parcelas >= 1 AND parcelas <= 120),
  percentual_exito    numeric(5, 2) CHECK (percentual_exito IS NULL OR (percentual_exito >= 0 AND percentual_exito <= 100)),
  vencimento          date,
  situacao            text NOT NULL DEFAULT 'aberto' CHECK (situacao IN ('aberto', 'quitado', 'cancelado')),
  observacoes         text,
  criado_por          integer,
  criado_em           timestamptz NOT NULL DEFAULT now(),
  atualizado_em       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE SET NULL (processo_id),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX honorarios_conta_cliente ON honorarios (conta_id, cliente_id);

CREATE TABLE honorarios_pagamentos (
  id              serial PRIMARY KEY,
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  honorario_id    integer NOT NULL,
  valor_centavos  integer NOT NULL CHECK (valor_centavos > 0),
  data_pagamento  date NOT NULL DEFAULT CURRENT_DATE,
  forma           text NOT NULL DEFAULT 'pix' CHECK (forma IN ('pix', 'transferencia', 'boleto', 'cartao', 'dinheiro', 'outro')),
  observacoes     text,
  criado_por      integer,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, honorario_id) REFERENCES honorarios (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX honorarios_pagamentos_contrato ON honorarios_pagamentos (conta_id, honorario_id, data_pagamento DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['honorarios', 'honorarios_pagamentos'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
  END LOOP;
END $$;
INSERT INTO schema_migracoes (versao) VALUES ('025_honorarios.sql');

-- api/migracoes/026_documentos_arquivos.sql
-- Documentos privados do cliente e do processo com adendos imutáveis (Issue #24).
-- Documento assinado nunca é sobrescrito nem excluído: correção entra como adendo ligado ao original.
-- RLS segue 008_equipe_acessos.sql: se o documento pertence a um processo, só quem vê o processo vê o documento.

CREATE TABLE documentos_arquivos (
  id                serial PRIMARY KEY,
  conta_id          integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  cliente_id        integer,
  processo_id       integer,
  documento_pai_id  integer,
  titulo            text NOT NULL,
  nome_arquivo      text NOT NULL,
  mime              text NOT NULL,
  tamanho_bytes     integer NOT NULL CHECK (tamanho_bytes > 0),
  sha256            text NOT NULL,
  caminho_disco     text NOT NULL,
  assinado          boolean NOT NULL DEFAULT false,
  observacoes       text,
  criado_por        integer,
  criado_em         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id) ON DELETE SET NULL (cliente_id),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE SET NULL (processo_id),
  FOREIGN KEY (conta_id, documento_pai_id) REFERENCES documentos_arquivos (conta_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX documentos_arquivos_conta ON documentos_arquivos (conta_id, criado_em DESC);
CREATE INDEX documentos_arquivos_pai ON documentos_arquivos (conta_id, documento_pai_id);

-- Trava no banco: conteúdo/metadados de documento assinado ou adendo não podem ser alterados nem excluídos,
-- mas permite SET NULL automático de FK (cliente_id/processo_id/criado_por) e remoção em cascata da conta.
CREATE OR REPLACE FUNCTION proteger_documento_imutavel() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF (OLD.assinado OR OLD.documento_pai_id IS NOT NULL) AND EXISTS (SELECT 1 FROM contas WHERE id = OLD.conta_id) THEN
      RAISE EXCEPTION 'Documento assinado ou adendo não pode ser excluído.';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (OLD.assinado OR OLD.documento_pai_id IS NOT NULL) AND (
      NEW.titulo IS DISTINCT FROM OLD.titulo
      OR NEW.nome_arquivo IS DISTINCT FROM OLD.nome_arquivo
      OR NEW.mime IS DISTINCT FROM OLD.mime
      OR NEW.tamanho_bytes IS DISTINCT FROM OLD.tamanho_bytes
      OR NEW.sha256 IS DISTINCT FROM OLD.sha256
      OR NEW.caminho_disco IS DISTINCT FROM OLD.caminho_disco
      OR NEW.assinado IS DISTINCT FROM OLD.assinado
      OR NEW.documento_pai_id IS DISTINCT FROM OLD.documento_pai_id
    ) THEN
      RAISE EXCEPTION 'Documento assinado ou adendo não pode ser alterado; envie um novo adendo.';
    END IF;
    RETURN NEW;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_documentos_arquivos_imutavel
  BEFORE UPDATE OR DELETE ON documentos_arquivos
  FOR EACH ROW EXECUTE FUNCTION proteger_documento_imutavel();

ALTER TABLE documentos_arquivos ENABLE ROW LEVEL SECURITY;
ALTER TABLE documentos_arquivos FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON documentos_arquivos
  USING (conta_id = conta_atual() AND (processo_id IS NULL OR EXISTS (SELECT 1 FROM processos p WHERE p.id = documentos_arquivos.processo_id)))
  WITH CHECK (conta_id = conta_atual());
INSERT INTO schema_migracoes (versao) VALUES ('026_documentos_arquivos.sql');

-- api/migracoes/027_auditoria.sql
-- Trilha de auditoria somente-inclusão (Issue #27).
-- Registra quem fez o quê e quando, com antes/depois. UPDATE e DELETE bloqueados no banco.

CREATE TABLE auditoria (
  id            bigserial PRIMARY KEY,
  conta_id      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  usuario_id    integer,
  usuario_nome  text,
  acao          text NOT NULL,
  entidade      text NOT NULL,
  entidade_id   text,
  antes         jsonb,
  depois        jsonb,
  ip            text,
  criado_em     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auditoria_conta_em ON auditoria (conta_id, criado_em DESC);

CREATE OR REPLACE FUNCTION bloquear_alteracao_auditoria() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'A trilha de auditoria é somente inclusão e não pode ser alterada ou apagada.';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_auditoria_somente_inclusao
  BEFORE UPDATE OR DELETE ON auditoria
  FOR EACH ROW EXECUTE FUNCTION bloquear_alteracao_auditoria();

ALTER TABLE auditoria ENABLE ROW LEVEL SECURITY;
ALTER TABLE auditoria FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON auditoria
  USING (conta_id = conta_atual())
  WITH CHECK (conta_id = conta_atual());
INSERT INTO schema_migracoes (versao) VALUES ('027_auditoria.sql');

-- api/migracoes/028_coletor_conferencia.sql
-- Conferência do arquivo do Rito Coletor: o programa calcula o SHA-256 do próprio arquivo e manda no "olá"; o
-- servidor compara com o que publicou para este endereço (GET /api/coletor/programa). Diferente = arquivo trocado ou
-- editado depois de baixar: a tela avisa. (Numerada 028 para não colidir com 024 do editor nem 025–027 da #48.)
ALTER TABLE coletores ADD COLUMN arquivo_sha256 text;
ALTER TABLE coletores ADD COLUMN arquivo_confere boolean;   -- null = coletor antigo, que ainda não manda o hash
INSERT INTO schema_migracoes (versao) VALUES ('028_coletor_conferencia.sql');

-- api/migracoes/029_casos.sql
-- Casos (Issue #58, fase 1): agrupam o trabalho feito para um cliente.
-- Cliente → Caso → Processos (0..N) e, nas próximas fases, lançamentos de horas e cobrança.
-- Um processo pertence a no máximo um caso; processo sem caso continua válido.

CREATE TABLE casos (
  id              serial PRIMARY KEY,
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  cliente_id      integer NOT NULL,
  titulo          text NOT NULL,
  codigo          text,                        -- número da pasta interno do escritório (opcional)
  area            text,                        -- trabalhista, cível, tributário, consultivo...
  responsavel_id  integer,
  situacao        text NOT NULL DEFAULT 'ativo' CHECK (situacao IN ('ativo', 'encerrado')),
  aberto_em       date NOT NULL DEFAULT CURRENT_DATE,
  encerrado_em    date,
  observacoes     text,
  criado_por      integer,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  atualizado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  CHECK (encerrado_em IS NULL OR encerrado_em >= aberto_em),
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, responsavel_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (responsavel_id),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX casos_conta_cliente ON casos (conta_id, cliente_id);
CREATE UNIQUE INDEX casos_codigo ON casos (conta_id, lower(codigo)) WHERE codigo IS NOT NULL;

ALTER TABLE casos ENABLE ROW LEVEL SECURITY;
ALTER TABLE casos FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON casos USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());

-- processo → caso (opcional). Apagar o caso solta o processo, não apaga.
ALTER TABLE processos ADD COLUMN caso_id integer;
ALTER TABLE processos ADD CONSTRAINT processos_caso_fk
  FOREIGN KEY (conta_id, caso_id) REFERENCES casos (conta_id, id) ON DELETE SET NULL (caso_id);
CREATE INDEX processos_caso ON processos (conta_id, caso_id) WHERE caso_id IS NOT NULL;
INSERT INTO schema_migracoes (versao) VALUES ('029_casos.sql');

-- api/migracoes/030_cobranca.sql
-- Cobrança (Issue #58, fase 2): categorias profissionais, tabelas de honorários, regime de cobrança por caso
-- e permissões extras por usuário (aprovar horas, faturar, gerir cobrança).

-- ---------- categorias profissionais (customizáveis: "Advogado Sênior 4", "Estagiário 2º ano") ----------
CREATE TABLE categorias_profissionais (
  id            serial PRIMARY KEY,
  conta_id      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  nome          text NOT NULL,
  cargo         text,                      -- agrupador opcional: "Advogado", "Estagiário"
  nivel         integer CHECK (nivel IS NULL OR nivel BETWEEN 0 AND 99),
  ordem         integer NOT NULL DEFAULT 0,
  ativa         boolean NOT NULL DEFAULT true,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id)
);
CREATE UNIQUE INDEX categorias_profissionais_nome ON categorias_profissionais (conta_id, lower(nome));

-- ---------- por usuário: categoria e permissões extras ----------
-- aprovar_horas: só nos casos em que é responsável · aprovar_horas_todos: em todos os casos
-- faturar: gerar e emitir faturas · gerir_cobranca: categorias, tabelas e regime de cobrança dos casos
ALTER TABLE usuarios ADD COLUMN categoria_id integer;
ALTER TABLE usuarios ADD CONSTRAINT usuarios_categoria_fk
  FOREIGN KEY (conta_id, categoria_id) REFERENCES categorias_profissionais (conta_id, id) ON DELETE SET NULL (categoria_id);
ALTER TABLE usuarios ADD COLUMN permissoes_extras text[] NOT NULL DEFAULT '{}'
  CHECK (permissoes_extras <@ ARRAY['aprovar_horas', 'aprovar_horas_todos', 'faturar', 'gerir_cobranca']::text[]);

-- ---------- tabelas de honorários (valor da hora por categoria) ----------
CREATE TABLE tabelas_honorarios (
  id                serial PRIMARY KEY,
  conta_id          integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  nome              text NOT NULL,
  padrao            boolean NOT NULL DEFAULT false,  -- tabela do escritório quando o caso não indica outra
  vigencia_inicio   date,
  vigencia_fim      date,
  ativa             boolean NOT NULL DEFAULT true,
  observacoes       text,
  criado_em         timestamptz NOT NULL DEFAULT now(),
  atualizado_em     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  CHECK (vigencia_fim IS NULL OR vigencia_inicio IS NULL OR vigencia_fim >= vigencia_inicio)
);
CREATE UNIQUE INDEX tabelas_honorarios_uma_padrao ON tabelas_honorarios (conta_id) WHERE padrao;

CREATE TABLE tabelas_honorarios_itens (
  conta_id              integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  tabela_id             integer NOT NULL,
  categoria_id          integer NOT NULL,
  valor_hora_centavos   integer NOT NULL CHECK (valor_hora_centavos >= 0 AND valor_hora_centavos <= 100000000),
  PRIMARY KEY (tabela_id, categoria_id),
  FOREIGN KEY (conta_id, tabela_id) REFERENCES tabelas_honorarios (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, categoria_id) REFERENCES categorias_profissionais (conta_id, id) ON DELETE CASCADE
);

-- ---------- regime de cobrança do caso (um por caso; histórico na auditoria) ----------
CREATE TABLE casos_cobranca (
  caso_id                       integer PRIMARY KEY,
  conta_id                      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  regime                        text NOT NULL CHECK (regime IN ('por_hora', 'fixo', 'por_processo')),
  tabela_id                     integer,               -- por_hora e excedente da franquia; vazio = tabela padrão
  teto_centavos                 integer CHECK (teto_centavos IS NULL OR teto_centavos > 0),
  teto_periodo                  text CHECK (teto_periodo IS NULL OR teto_periodo IN ('mensal', 'total')),
  valor_fixo_centavos           integer CHECK (valor_fixo_centavos IS NULL OR valor_fixo_centavos >= 0),
  periodicidade                 text CHECK (periodicidade IS NULL OR periodicidade IN ('mensal', 'unico')),
  franquia_minutos              integer CHECK (franquia_minutos IS NULL OR franquia_minutos > 0),
  valor_por_processo_centavos   integer CHECK (valor_por_processo_centavos IS NULL OR valor_por_processo_centavos >= 0),
  percentual_exito              numeric(5, 2) CHECK (percentual_exito IS NULL OR (percentual_exito >= 0 AND percentual_exito <= 100)),
  observacoes                   text,
  atualizado_em                 timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (conta_id, caso_id) REFERENCES casos (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, tabela_id) REFERENCES tabelas_honorarios (conta_id, id) ON DELETE SET NULL (tabela_id),
  CHECK ((teto_centavos IS NULL) = (teto_periodo IS NULL)),
  CHECK (regime <> 'fixo' OR (valor_fixo_centavos IS NOT NULL AND periodicidade IS NOT NULL)),
  CHECK (regime <> 'por_processo' OR valor_por_processo_centavos IS NOT NULL),
  CHECK (regime = 'fixo' OR franquia_minutos IS NULL),
  CHECK (regime = 'por_hora' OR teto_centavos IS NULL)
);

-- valor da hora de um profissional específico num caso (sobrepõe a tabela)
CREATE TABLE casos_valores_profissional (
  conta_id              integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  caso_id               integer NOT NULL,
  usuario_id            integer NOT NULL,
  valor_hora_centavos   integer NOT NULL CHECK (valor_hora_centavos >= 0 AND valor_hora_centavos <= 100000000),
  PRIMARY KEY (caso_id, usuario_id),
  FOREIGN KEY (conta_id, caso_id) REFERENCES casos (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE CASCADE
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['categorias_profissionais', 'tabelas_honorarios', 'tabelas_honorarios_itens', 'casos_cobranca', 'casos_valores_profissional'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
  END LOOP;
END $$;
INSERT INTO schema_migracoes (versao) VALUES ('030_cobranca.sql');

-- api/migracoes/031_apontamentos.sql
-- Lançamento de horas (Issue #58, fase 3): tempo gasto em um caso (processo opcional).
-- O valor da hora é congelado no lançamento (mudança de tabela depois não altera horas já lançadas).
-- situacao: aberto → (fase 4) aprovado | glosado → faturado.

CREATE TABLE apontamentos (
  id                    serial PRIMARY KEY,
  conta_id              integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  caso_id               integer NOT NULL,
  processo_id           integer,
  usuario_id            integer NOT NULL,          -- quem trabalhou
  data                  date NOT NULL DEFAULT CURRENT_DATE,
  minutos               integer NOT NULL CHECK (minutos > 0 AND minutos <= 1440),
  descricao             text NOT NULL,
  faturavel             boolean NOT NULL DEFAULT true,
  valor_hora_centavos   integer CHECK (valor_hora_centavos IS NULL OR valor_hora_centavos >= 0),
  valor_origem          text,                      -- profissional_no_caso | tabela_do_caso | tabela_padrao | sem_categoria | sem_valor
  situacao              text NOT NULL DEFAULT 'aberto' CHECK (situacao IN ('aberto', 'aprovado', 'glosado', 'faturado')),
  criado_por            integer,
  criado_em             timestamptz NOT NULL DEFAULT now(),
  atualizado_em         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, caso_id) REFERENCES casos (conta_id, id),                -- NO ACTION: histórico de horas segura o caso (conta apagada leva tudo)
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE SET NULL (processo_id),
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX apontamentos_caso ON apontamentos (conta_id, caso_id, data DESC);
CREATE INDEX apontamentos_usuario ON apontamentos (conta_id, usuario_id, data DESC);

-- isolamento por escritório + lançamento em processo restrito só aparece para quem vê o processo
ALTER TABLE apontamentos ENABLE ROW LEVEL SECURITY;
ALTER TABLE apontamentos FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON apontamentos
  USING (conta_id = conta_atual() AND (processo_id IS NULL OR EXISTS (SELECT 1 FROM processos p WHERE p.id = apontamentos.processo_id)))
  WITH CHECK (conta_id = conta_atual());
INSERT INTO schema_migracoes (versao) VALUES ('031_apontamentos.sql');

-- api/migracoes/032_faturas.sql
-- Revisão de horas e faturas (Issue #58, fase 4).
-- Revisão: aprovar (com ajuste opcional de minutos cobrados) ou glosar, sempre com motivo quando reduz.
-- Fatura: por caso e período, numerada por escritório; ao emitir, as horas ficam "faturado" e a fatura vira
-- uma conta a receber em honorarios (modalidade própria 'fatura', descrição "Fatura nº N"). Cancelar devolve as horas.

-- ---------- honorarios: modalidade 'fatura' (separa o que veio do faturamento dos contratos manuais) ----------
ALTER TABLE honorarios DROP CONSTRAINT honorarios_modalidade_check;
ALTER TABLE honorarios ADD CONSTRAINT honorarios_modalidade_check CHECK (modalidade IN ('fixo', 'parcelado', 'exito', 'fatura'));

-- ---------- revisão nos lançamentos ----------
ALTER TABLE apontamentos ADD COLUMN minutos_faturados integer CHECK (minutos_faturados IS NULL OR (minutos_faturados >= 0 AND minutos_faturados <= minutos));
ALTER TABLE apontamentos ADD COLUMN revisao_motivo text;
ALTER TABLE apontamentos ADD COLUMN revisado_por integer;
ALTER TABLE apontamentos ADD COLUMN revisado_em timestamptz;
ALTER TABLE apontamentos ADD COLUMN fatura_id integer;
ALTER TABLE apontamentos ADD CONSTRAINT apontamentos_revisor_fk
  FOREIGN KEY (conta_id, revisado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (revisado_por);

-- ---------- por processo: cobrar todo mês ou uma vez por processo ----------
ALTER TABLE casos_cobranca ADD COLUMN periodicidade_processo text
  CHECK (periodicidade_processo IS NULL OR periodicidade_processo IN ('mensal', 'unico'));
ALTER TABLE casos_cobranca ADD CONSTRAINT casos_cobranca_periodicidade_processo
  CHECK (regime = 'por_processo' OR periodicidade_processo IS NULL);

-- ---------- faturas ----------
CREATE TABLE faturas (
  id                        serial PRIMARY KEY,
  conta_id                  integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  numero                    integer NOT NULL CHECK (numero > 0),
  caso_id                   integer NOT NULL,
  cliente_id                integer NOT NULL,
  periodo_de                date NOT NULL,
  periodo_ate               date NOT NULL,
  regime                    text NOT NULL,
  situacao                  text NOT NULL DEFAULT 'emitida' CHECK (situacao IN ('emitida', 'cancelada')),
  valor_horas_centavos      bigint NOT NULL DEFAULT 0,   -- horas faturáveis (já com o corte do teto)
  desconto_teto_centavos    bigint NOT NULL DEFAULT 0,   -- quanto o teto cortou
  valor_fixo_centavos       bigint NOT NULL DEFAULT 0,
  valor_excedente_centavos  bigint NOT NULL DEFAULT 0,   -- horas acima da franquia (regime fixo)
  valor_processos_centavos  bigint NOT NULL DEFAULT 0,
  valor_total_centavos      bigint NOT NULL CHECK (valor_total_centavos >= 0),
  detalhes                  jsonb NOT NULL DEFAULT '{}', -- memória de cálculo (meses, franquia, processos)
  honorario_id              integer,
  vencimento                date,
  observacoes               text,
  motivo_cancelamento       text,
  criado_por                integer,
  emitida_em                timestamptz NOT NULL DEFAULT now(),
  cancelada_em              timestamptz,
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, numero),
  CHECK (periodo_ate >= periodo_de),
  FOREIGN KEY (conta_id, caso_id) REFERENCES casos (conta_id, id),
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id),
  FOREIGN KEY (conta_id, honorario_id) REFERENCES honorarios (conta_id, id) ON DELETE SET NULL (honorario_id),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX faturas_caso ON faturas (conta_id, caso_id, periodo_de);

ALTER TABLE apontamentos ADD CONSTRAINT apontamentos_fatura_fk
  FOREIGN KEY (conta_id, fatura_id) REFERENCES faturas (conta_id, id) ON DELETE SET NULL (fatura_id);
CREATE INDEX apontamentos_fatura ON apontamentos (conta_id, fatura_id) WHERE fatura_id IS NOT NULL;

-- processos cobrados em cada fatura (competência = 1º dia do mês; NULL quando a cobrança é única)
CREATE TABLE faturas_processos (
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  fatura_id       integer NOT NULL,
  processo_id     integer NOT NULL,
  competencia     date,
  valor_centavos  bigint NOT NULL CHECK (valor_centavos >= 0),
  FOREIGN KEY (conta_id, fatura_id) REFERENCES faturas (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id)
);
CREATE INDEX faturas_processos_processo ON faturas_processos (conta_id, processo_id);

-- ---------- configuração do faturamento por escritório ----------
-- unidade_minutos: todo lançamento é múltiplo dela (arredonda para cima). 1 = minuto exato (padrão).
CREATE TABLE faturamento_config (
  conta_id         integer PRIMARY KEY DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  unidade_minutos  integer NOT NULL DEFAULT 1 CHECK (unidade_minutos IN (1, 5, 10, 15)),
  atualizado_em    timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['faturas', 'faturas_processos', 'faturamento_config'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
  END LOOP;
END $$;
INSERT INTO schema_migracoes (versao) VALUES ('032_faturas.sql');

-- api/migracoes/033_conexoes_canais.sql
-- Conexões multi-provedor do WhatsApp do escritório: catálogo de canais (Simulador, QR/Baileys,
-- API oficial da Meta, Evolution API, WAHA, Z-API e UAZAPI), credenciais cifradas e token de webhook.
-- Numerada 033 para não colidir com #38 (011–023), #55 (024), #48 (025–027), #54 (028) nem #59 (029–032).

ALTER TABLE wa_conexoes
  ADD COLUMN IF NOT EXISTS provedor_ativo text NOT NULL DEFAULT 'simulador'
    CHECK (provedor_ativo IN ('simulador', 'baileys', 'meta', 'evolution', 'waha', 'zapi', 'uazapi'));

ALTER TABLE wa_conexoes
  ADD COLUMN IF NOT EXISTS config_provedores jsonb NOT NULL DEFAULT '{}';

ALTER TABLE wa_conexoes
  ADD COLUMN IF NOT EXISTS webhook_token text;
INSERT INTO schema_migracoes (versao) VALUES ('033_conexoes_canais.sql');

-- api/migracoes/034_atendimento_whatsapp.sql
-- Atendimento / CRM de WhatsApp multiequipe: setores de atendimento, atribuição de responsável,
-- status aberta/resolvida, contador de não lidas e notas internas privadas da equipe.
-- Numerada 034 para não colidir com #38 (011–023), #55 (024), #48 (025–027), #54 (028), #59 (029–032) nem Conexões (033).

CREATE TABLE IF NOT EXISTS wa_setores (
  id          serial PRIMARY KEY,
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  nome        text NOT NULL,
  cor         text NOT NULL DEFAULT '#4f46e5',
  descricao   text,
  ordem       integer NOT NULL DEFAULT 0,
  ativo       boolean NOT NULL DEFAULT true,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS wa_setores_nome_idx ON wa_setores (conta_id, lower(nome));

ALTER TABLE wa_conversas
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta', 'resolvida'));
ALTER TABLE wa_conversas
  ADD COLUMN IF NOT EXISTS resolvida_em timestamptz;
ALTER TABLE wa_conversas
  ADD COLUMN IF NOT EXISTS setor_id integer;
ALTER TABLE wa_conversas
  ADD COLUMN IF NOT EXISTS responsavel_id integer;
ALTER TABLE wa_conversas
  ADD COLUMN IF NOT EXISTS nao_lidas integer NOT NULL DEFAULT 0 CHECK (nao_lidas >= 0);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wa_conversas_setor_fk') THEN
    ALTER TABLE wa_conversas ADD CONSTRAINT wa_conversas_setor_fk
      FOREIGN KEY (conta_id, setor_id) REFERENCES wa_setores (conta_id, id) ON DELETE SET NULL (setor_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wa_conversas_responsavel_fk') THEN
    ALTER TABLE wa_conversas ADD CONSTRAINT wa_conversas_responsavel_fk
      FOREIGN KEY (conta_id, responsavel_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (responsavel_id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS wa_conversas_status_setor ON wa_conversas (conta_id, status, setor_id);

CREATE TABLE IF NOT EXISTS wa_notas_internas (
  id            serial PRIMARY KEY,
  conta_id      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  conversa_id   integer NOT NULL,
  usuario_id    integer,
  texto         text NOT NULL,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, conversa_id) REFERENCES wa_conversas (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (usuario_id)
);
CREATE INDEX IF NOT EXISTS wa_notas_internas_conversa ON wa_notas_internas (conta_id, conversa_id, id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wa_setores', 'wa_notas_internas'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'isolamento') THEN
      EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
    END IF;
  END LOOP;
END $$;
INSERT INTO schema_migracoes (versao) VALUES ('034_atendimento_whatsapp.sql');

-- api/migracoes/035_whatsapp_provedores.sql
-- WhatsApp por provedor de verdade (envio, status e recebimento pela Meta, Evolution, WAHA, Z-API, UAZAPI ou QR).
--
-- 1. provedor_ativo vazio = "o padrão do servidor" (WHATSAPP_PROVEDOR no .env). Antes, toda conta ficava em
--    'simulador' por padrão, e um servidor configurado com QR passaria a não enviar nada depois da 033.
-- 2. Rota do webhook público: a mensagem chega sem login, só com o token na URL. Esta tabela (sem RLS, como
--    integracoes) acha o escritório pelo SHA-256 do token; o token em si fica só em wa_conexoes.

ALTER TABLE wa_conexoes ALTER COLUMN provedor_ativo DROP DEFAULT;
ALTER TABLE wa_conexoes ALTER COLUMN provedor_ativo DROP NOT NULL;
UPDATE wa_conexoes SET provedor_ativo = NULL WHERE provedor_ativo = 'simulador' AND config_provedores = '{}'::jsonb;

CREATE TABLE IF NOT EXISTS wa_webhook_rotas (
  token_hash  text PRIMARY KEY,
  conta_id    integer NOT NULL UNIQUE REFERENCES contas(id) ON DELETE CASCADE,
  criado_em   timestamptz NOT NULL DEFAULT now()
);

-- tokens que já existiam (gerados pela tela de Conexões antes desta migração)
INSERT INTO wa_webhook_rotas (token_hash, conta_id)
  SELECT encode(sha256(convert_to(webhook_token, 'UTF8')), 'hex'), conta_id FROM wa_conexoes WHERE webhook_token IS NOT NULL
  ON CONFLICT DO NOTHING;
INSERT INTO schema_migracoes (versao) VALUES ('035_whatsapp_provedores.sql');

-- api/migracoes/036_whatsapp_equipe.sql
-- WhatsApp da equipe (como na GPI): um número do escritório para todos, cada mensagem sai assinada com o nome de quem
-- respondeu, a conversa pode ser puxada por quem vai atender, e respostas rápidas com variáveis.

-- assinatura "*Ana:* ..." nas mensagens da equipe (o responsável pode desligar)
ALTER TABLE wa_conexoes ADD COLUMN IF NOT EXISTS assinar_equipe boolean NOT NULL DEFAULT true;
-- as respostas padrão já foram criadas uma vez (apagar todas não faz elas voltarem)
ALTER TABLE wa_conexoes ADD COLUMN IF NOT EXISTS respostas_iniciadas boolean NOT NULL DEFAULT false;

-- quando a conversa foi puxada por quem está com ela (responsavel_id, da 034)
ALTER TABLE wa_conversas ADD COLUMN IF NOT EXISTS responsavel_desde timestamptz;

-- respostas rápidas: usuario_id vazio = do escritório (todos usam, só o responsável edita); preenchido = pessoal
CREATE TABLE IF NOT EXISTS wa_respostas_rapidas (
  id             serial PRIMARY KEY,
  conta_id       integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  usuario_id     integer,
  titulo         text NOT NULL CHECK (length(titulo) BETWEEN 1 AND 80),
  texto          text NOT NULL CHECK (length(texto) BETWEEN 1 AND 4000),
  categoria      text CHECK (categoria IS NULL OR length(categoria) <= 40),
  atalho         text CHECK (atalho IS NULL OR atalho ~ '^[a-z0-9_-]{1,30}$'),   -- digitado como /atalho
  usos           integer NOT NULL DEFAULT 0,
  ultimo_uso_em  timestamptz,
  criado_por     integer,
  criado_em      timestamptz NOT NULL DEFAULT now(),
  atualizado_em  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
-- o mesmo atalho não se repete entre as do escritório, nem entre as pessoais de uma pessoa
CREATE UNIQUE INDEX IF NOT EXISTS wa_respostas_atalho ON wa_respostas_rapidas (conta_id, COALESCE(usuario_id, 0), atalho) WHERE atalho IS NOT NULL;

ALTER TABLE wa_respostas_rapidas ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa_respostas_rapidas FORCE ROW LEVEL SECURITY;
-- do escritório: todos veem; pessoal: só a própria pessoa (rotina do servidor, sem usuário, vê todas)
CREATE POLICY isolamento ON wa_respostas_rapidas
  USING (conta_id = conta_atual() AND (usuario_id IS NULL OR usuario_atual() IS NULL OR usuario_id = usuario_atual()))
  WITH CHECK (conta_id = conta_atual() AND (usuario_id IS NULL OR usuario_atual() IS NULL OR usuario_id = usuario_atual()));
INSERT INTO schema_migracoes (versao) VALUES ('036_whatsapp_equipe.sql');

-- api/migracoes/037_aviso_cliente_processo.sql
-- Aviso automático ao cliente quando chega ato relevante no processo dele (src/cerebro.js), pela fila da secretaria:
-- mesmo horário permitido, limite por dia, pausa entre mensagens e conferência na hora de enviar.
--   tipo 'atualizacao' · processo_id · eventos (movimentações avisadas) · chave (não repete o mesmo aviso)
--   situacao 'revisao': o escritório escolheu revisar antes (fica esperando o advogado aprovar ou descartar)

ALTER TABLE wa_fila DROP CONSTRAINT IF EXISTS wa_fila_tipo_check;
ALTER TABLE wa_fila ADD CONSTRAINT wa_fila_tipo_check CHECK (tipo IN ('confirmacao', 'instrucoes', 'resposta', 'atualizacao'));
ALTER TABLE wa_fila DROP CONSTRAINT IF EXISTS wa_fila_situacao_check;
ALTER TABLE wa_fila ADD CONSTRAINT wa_fila_situacao_check CHECK (situacao IN ('pendente', 'enviada', 'cancelada', 'erro', 'revisao'));

ALTER TABLE wa_fila ADD COLUMN IF NOT EXISTS processo_id integer;
ALTER TABLE wa_fila ADD COLUMN IF NOT EXISTS eventos jsonb;
ALTER TABLE wa_fila ADD COLUMN IF NOT EXISTS chave text;
ALTER TABLE wa_fila ADD COLUMN IF NOT EXISTS revisado_por integer;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wa_fila_processo_fk') THEN
    ALTER TABLE wa_fila ADD CONSTRAINT wa_fila_processo_fk FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wa_fila_revisor_fk') THEN
    ALTER TABLE wa_fila ADD CONSTRAINT wa_fila_revisor_fk FOREIGN KEY (conta_id, revisado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (revisado_por);
  END IF;
END $$;

-- o mesmo conjunto de atos não vira dois avisos para o mesmo cliente
CREATE UNIQUE INDEX IF NOT EXISTS wa_fila_aviso_unico ON wa_fila (conta_id, processo_id, cliente_id, chave) WHERE tipo = 'atualizacao';
CREATE INDEX IF NOT EXISTS wa_fila_revisao ON wa_fila (conta_id, id) WHERE situacao = 'revisao';
INSERT INTO schema_migracoes (versao) VALUES ('037_aviso_cliente_processo.sql');

-- api/migracoes/038_whatsapp_midia.sql
-- Mídia nas conversas do WhatsApp (áudio, imagem, vídeo e documento) enviada pela equipe (src/wa-midia.js).
-- O arquivo fica em disco (WA_MIDIA_PASTA, fora do Git, permissão 600); aqui ficam o tipo conferido pelos bytes, o
-- tamanho, o SHA-256 e o caminho. A mensagem da conversa aponta para a mídia (texto = legenda ou "[áudio]").

CREATE TABLE IF NOT EXISTS wa_midias (
  id           serial PRIMARY KEY,
  conta_id     integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  conversa_id  integer NOT NULL,
  tipo         text NOT NULL CHECK (tipo IN ('imagem', 'audio', 'video', 'documento')),
  mime         text NOT NULL,
  nome         text NOT NULL,
  tamanho      integer NOT NULL CHECK (tamanho > 0),
  sha256       text NOT NULL,
  caminho      text NOT NULL,
  voz          boolean NOT NULL DEFAULT false,      -- áudio gravado na hora (mensagem de voz)
  criado_por   integer,
  criado_em    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, conversa_id) REFERENCES wa_conversas (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX IF NOT EXISTS wa_midias_conversa ON wa_midias (conta_id, conversa_id);

ALTER TABLE wa_midias ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa_midias FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON wa_midias USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());

ALTER TABLE wa_mensagens ADD COLUMN IF NOT EXISTS midia_id integer;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wa_mensagens_midia_fk') THEN
    ALTER TABLE wa_mensagens ADD CONSTRAINT wa_mensagens_midia_fk FOREIGN KEY (conta_id, midia_id) REFERENCES wa_midias (conta_id, id) ON DELETE SET NULL (midia_id);
  END IF;
END $$;
INSERT INTO schema_migracoes (versao) VALUES ('038_whatsapp_midia.sql');

-- api/migracoes/039_atividades_despesas.sql
-- Tipos de atividade (com texto modelo) e Despesas do caso (Issue #58).
-- Tipos de atividade e de despesa: listas do escritório, editadas por quem gere a cobrança; os padrões são
-- criados pela API na primeira leitura de cada escritório. Desativar em vez de excluir (histórico).
-- Despesa: lançada num caso (processo opcional), passa pela mesma revisão das horas; aprovada e reembolsável
-- entra na fatura; se o profissional pagou do bolso, o escritório controla o reembolso a ele.

CREATE TABLE tipos_atividade (
  id          serial PRIMARY KEY,
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  nome        text NOT NULL CHECK (length(nome) BETWEEN 1 AND 80),
  modelo      text CHECK (modelo IS NULL OR length(modelo) <= 2000),
  ativo       boolean NOT NULL DEFAULT true,
  ordem       integer NOT NULL DEFAULT 0,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id)
);
CREATE UNIQUE INDEX tipos_atividade_nome ON tipos_atividade (conta_id, lower(nome));

ALTER TABLE apontamentos ADD COLUMN tipo_atividade_id integer;
ALTER TABLE apontamentos ADD CONSTRAINT apontamentos_tipo_atividade_fk
  FOREIGN KEY (conta_id, tipo_atividade_id) REFERENCES tipos_atividade (conta_id, id) ON DELETE SET NULL (tipo_atividade_id);

CREATE TABLE tipos_despesa (
  id          serial PRIMARY KEY,
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  nome        text NOT NULL CHECK (length(nome) BETWEEN 1 AND 80),
  ativo       boolean NOT NULL DEFAULT true,
  ordem       integer NOT NULL DEFAULT 0,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id)
);
CREATE UNIQUE INDEX tipos_despesa_nome ON tipos_despesa (conta_id, lower(nome));

CREATE TABLE despesas (
  id                  serial PRIMARY KEY,
  conta_id            integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  caso_id             integer NOT NULL,
  processo_id         integer,
  usuario_id          integer NOT NULL,                 -- quem teve a despesa
  data                date NOT NULL DEFAULT CURRENT_DATE,
  tipo_despesa_id     integer,
  descricao           text NOT NULL CHECK (length(descricao) BETWEEN 1 AND 2000),
  valor_centavos      integer NOT NULL CHECK (valor_centavos > 0),
  reembolsavel        boolean NOT NULL DEFAULT true,    -- cobrar do cliente na fatura
  pago_por            text NOT NULL DEFAULT 'escritorio' CHECK (pago_por IN ('escritorio', 'profissional')),
  reembolso_situacao  text CHECK (reembolso_situacao IS NULL OR reembolso_situacao IN ('pendente', 'pago')),
  reembolsado_em      timestamptz,
  reembolsado_por     integer,
  comprovante_id      integer,
  situacao            text NOT NULL DEFAULT 'aberto' CHECK (situacao IN ('aberto', 'aprovado', 'glosado', 'faturado')),
  revisao_motivo      text,
  revisado_por        integer,
  revisado_em         timestamptz,
  fatura_id           integer,
  criado_por          integer,
  criado_em           timestamptz NOT NULL DEFAULT now(),
  atualizado_em       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  -- reembolso ao profissional só existe quando foi ele quem pagou
  CHECK (pago_por = 'profissional' OR reembolso_situacao IS NULL),
  FOREIGN KEY (conta_id, caso_id) REFERENCES casos (conta_id, id),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE SET NULL (processo_id),
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id),
  FOREIGN KEY (conta_id, tipo_despesa_id) REFERENCES tipos_despesa (conta_id, id) ON DELETE SET NULL (tipo_despesa_id),
  FOREIGN KEY (conta_id, comprovante_id) REFERENCES documentos_arquivos (conta_id, id) ON DELETE SET NULL (comprovante_id),
  FOREIGN KEY (conta_id, revisado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (revisado_por),
  FOREIGN KEY (conta_id, reembolsado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (reembolsado_por),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por),
  FOREIGN KEY (conta_id, fatura_id) REFERENCES faturas (conta_id, id) ON DELETE SET NULL (fatura_id)
);
CREATE INDEX despesas_caso ON despesas (conta_id, caso_id, data DESC);
CREATE INDEX despesas_usuario ON despesas (conta_id, usuario_id, data DESC);
CREATE INDEX despesas_fatura ON despesas (conta_id, fatura_id) WHERE fatura_id IS NOT NULL;

ALTER TABLE faturas ADD COLUMN valor_despesas_centavos bigint NOT NULL DEFAULT 0;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['tipos_atividade', 'tipos_despesa'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
  END LOOP;
END $$;

-- despesa em processo restrito só aparece para quem vê o processo (igual às horas)
ALTER TABLE despesas ENABLE ROW LEVEL SECURITY;
ALTER TABLE despesas FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON despesas
  USING (conta_id = conta_atual() AND (processo_id IS NULL OR EXISTS (SELECT 1 FROM processos p WHERE p.id = despesas.processo_id)))
  WITH CHECK (conta_id = conta_atual());
INSERT INTO schema_migracoes (versao) VALUES ('039_atividades_despesas.sql');

-- api/migracoes/039_indices_whatsapp.sql
-- Índices para as consultas novas do WhatsApp (revisão de desempenho da #64). As expressões são as MESMAS das consultas.

-- caixa de entrada: as 200 conversas mais recentes do escritório (antes: lia todas para ordenar)
CREATE INDEX IF NOT EXISTS wa_conversas_recentes
  ON wa_conversas (conta_id, (GREATEST(ultima_entrada_em, ultima_saida_em, criado_em)) DESC NULLS LAST);

-- detalhe do contato: processos em que o CPF/CNPJ ou o nome do cliente aparece nas partes (antes: varria todas as partes)
CREATE INDEX IF NOT EXISTS processo_partes_documento ON processo_partes (conta_id, documento) WHERE documento IS NOT NULL;
CREATE INDEX IF NOT EXISTS processo_partes_nome_norm
  ON processo_partes (conta_id, translate(lower(nome), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc'));

-- cliente pelo telefone (a cada mensagem recebida e no detalhe do contato): últimos 8 dígitos
CREATE INDEX IF NOT EXISTS clientes_tel8 ON clientes (conta_id, right(regexp_replace(telefone, '\D', '', 'g'), 8)) WHERE ativo;
INSERT INTO schema_migracoes (versao) VALUES ('039_indices_whatsapp.sql');

-- api/migracoes/040_acervo_jurisprudencia.sql
-- Acervo de jurisprudência do escritório (src/acervo.js): sentenças, acórdãos e decisões dos processos do escritório
-- (baixados pelo MNI) ou enviados pelo advogado (PDF/texto de outra fonte), guardados com o texto limpo para busca e
-- para a IA responder citando a decisão e a página.
-- Só atos do juízo (nada de petição ou documento das partes), nunca de processo ou documento em sigilo, com CPF/CNPJ
-- mascarados no texto. Quem vê: o escritório, e a decisão ligada a processo só quem vê o processo (mesma regra da RLS).

CREATE TABLE IF NOT EXISTS acervo_decisoes (
  id             serial PRIMARY KEY,
  conta_id       integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  processo_id    integer,
  numero_cnj     text,
  tribunal       text,
  orgao          text,
  classe         text,
  tipo           text NOT NULL CHECK (tipo IN ('sentenca', 'acordao', 'decisao', 'despacho', 'outro')),
  data           date,
  titulo         text NOT NULL CHECK (length(titulo) BETWEEN 1 AND 300),
  id_documento   text,
  -- resultado lido do dispositivo ("julgo procedente", "nego provimento"...); o advogado pode corrigir
  resultado      text CHECK (resultado IN ('procedente', 'parcialmente_procedente', 'improcedente', 'extinto', 'homologado',
                   'provido', 'parcialmente_provido', 'nao_provido', 'outro')),
  ementa         text,
  ementa_fonte   text CHECK (ementa_fonte IN ('documento', 'ia', 'dispositivo', 'manual')),
  temas          text[] NOT NULL DEFAULT '{}',
  notas          text,
  paginas        integer NOT NULL DEFAULT 1,
  texto          text NOT NULL,
  fonte          text NOT NULL CHECK (fonte IN ('mni', 'arquivo', 'texto')),
  sha256         text NOT NULL,
  adicionado_por integer,
  criado_em      timestamptz NOT NULL DEFAULT now(),
  atualizado_em  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, sha256),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE SET NULL (processo_id),
  FOREIGN KEY (conta_id, adicionado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (adicionado_por)
);
CREATE UNIQUE INDEX IF NOT EXISTS acervo_decisoes_documento ON acervo_decisoes (conta_id, processo_id, id_documento)
  WHERE processo_id IS NOT NULL AND id_documento IS NOT NULL;
CREATE INDEX IF NOT EXISTS acervo_decisoes_lista ON acervo_decisoes (conta_id, data DESC NULLS LAST, id DESC);

-- trechos (por página) com o vetor de busca: config "simple" sobre o texto SEM acento (feito no Node), e a consulta usa
-- prefixos ("dano:*" acha "danos"), o que dispensa a extensão unaccent
CREATE TABLE IF NOT EXISTS acervo_trechos (
  id          serial PRIMARY KEY,
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  decisao_id  integer NOT NULL,
  pagina      integer NOT NULL,
  ordem       integer NOT NULL,
  texto       text NOT NULL,
  busca       tsvector NOT NULL,
  FOREIGN KEY (conta_id, decisao_id) REFERENCES acervo_decisoes (conta_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS acervo_trechos_busca ON acervo_trechos USING gin (busca);
CREATE INDEX IF NOT EXISTS acervo_trechos_decisao ON acervo_trechos (conta_id, decisao_id, ordem);

ALTER TABLE acervo_decisoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE acervo_decisoes FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON acervo_decisoes
  USING (conta_id = conta_atual() AND (processo_id IS NULL OR EXISTS (SELECT 1 FROM processos p WHERE p.id = acervo_decisoes.processo_id)))
  WITH CHECK (conta_id = conta_atual());

ALTER TABLE acervo_trechos ENABLE ROW LEVEL SECURITY;
ALTER TABLE acervo_trechos FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON acervo_trechos
  USING (conta_id = conta_atual() AND EXISTS (SELECT 1 FROM acervo_decisoes d WHERE d.id = acervo_trechos.decisao_id))
  WITH CHECK (conta_id = conta_atual());
INSERT INTO schema_migracoes (versao) VALUES ('040_acervo_jurisprudencia.sql');

-- api/migracoes/041_meta_instagram_anuncios.sql
-- Meta (src/meta.js): um app da Meta por escritório para três coisas, pelas APIs oficiais (Graph API):
--   • Direct do Instagram (conta profissional ligada à página do Facebook) na mesma caixa da equipe do WhatsApp;
--   • Lead Ads (formulário de anúncio no Facebook/Instagram) virando lead no Rito, com campanha, anúncio e formulário;
--   • leitura do resultado das campanhas (gasto, leads, custo por lead) cruzada com quem virou cliente.
-- Token e App Secret ficam cifrados (contexto meta:conta:<id>); o webhook público tem token próprio por escritório.

CREATE TABLE IF NOT EXISTS meta_integracao (
  conta_id            integer PRIMARY KEY DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  app_secret_cifrado  text,
  token_cifrado       text,             -- token de usuário do sistema (ou de longa duração) do app da Meta
  verify_token        text,             -- conferido na verificação do webhook (GET hub.verify_token)
  webhook_token       text,             -- 48 hex, vai na URL do webhook
  pagina_id           text,
  pagina_nome         text,
  instagram_id        text,             -- conta profissional do Instagram ligada à página
  instagram_usuario   text,
  conta_anuncios_id   text,             -- act_123...
  instagram_ligado    boolean NOT NULL DEFAULT true,   -- Direct do Instagram entra na caixa da equipe
  leads_ligado        boolean NOT NULL DEFAULT true,   -- Lead Ads vira lead
  lead_whatsapp       boolean NOT NULL DEFAULT false,  -- manda a mensagem informativa no WhatsApp para o lead com telefone
  leads_buscados_em   timestamptz,      -- última busca de leads pela API (para quem não tem URL pública)
  atualizado_em       timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE meta_integracao ENABLE ROW LEVEL SECURITY;
ALTER TABLE meta_integracao FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON meta_integracao USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());

-- token do webhook → escritório (global, sem RLS: o webhook chega sem login). Só o hash do token fica aqui.
CREATE TABLE IF NOT EXISTS meta_webhook_rotas (
  token_hash  text PRIMARY KEY,
  conta_id    integer NOT NULL UNIQUE REFERENCES contas(id) ON DELETE CASCADE
);

-- canal da conversa: o Instagram entra na mesma caixa (jid "ig:<id do Instagram>", sem telefone)
ALTER TABLE wa_conversas ADD COLUMN IF NOT EXISTS canal text NOT NULL DEFAULT 'whatsapp';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wa_conversas_canal_check') THEN
    ALTER TABLE wa_conversas ADD CONSTRAINT wa_conversas_canal_check CHECK (canal IN ('whatsapp', 'instagram'));
  END IF;
END $$;

-- leads de anúncio e do Instagram
ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_origem_check;
ALTER TABLE leads ADD CONSTRAINT leads_origem_check CHECK (origem IN ('site', 'whatsapp', 'indicacao', 'outro', 'meta_ads', 'instagram'));
ALTER TABLE leads ADD COLUMN IF NOT EXISTS meta_lead_id text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS campanha_id text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS campanha_nome text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS anuncio_nome text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS formulario_id text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS plataforma text;      -- fb | ig (de onde veio o formulário)
ALTER TABLE leads ADD COLUMN IF NOT EXISTS respostas jsonb;      -- demais perguntas do formulário
CREATE UNIQUE INDEX IF NOT EXISTS leads_meta_lead ON leads (conta_id, meta_lead_id) WHERE meta_lead_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS leads_campanha ON leads (conta_id, campanha_id) WHERE campanha_id IS NOT NULL;
INSERT INTO schema_migracoes (versao) VALUES ('041_meta_instagram_anuncios.sql');

-- api/migracoes/042_acervo_sem_secretaria.sql
-- Acervo de jurisprudência (migração 040): a secretaria não lê nem grava, também no banco.
-- As rotas já barram quem não é do jurídico (exigirJuridico), mas a regra de 040 só pedia "ver o processo", e a
-- secretaria vê a linha do processo. Aqui a regra de cada tabela continua e ganha "e não é a secretaria", pelo papel do
-- usuário da requisição (rotina do servidor, sem usuário, segue igual). Independe da 029 da PR #38 (so_lista): vale em
-- qualquer ordem de merge.

CREATE OR REPLACE FUNCTION usuario_eh_secretaria() RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT EXISTS (SELECT 1 FROM usuarios WHERE id = usuario_atual() AND papel = 'secretaria') $$;

DO $$
DECLARE t text; q text; c text;
BEGIN
  FOREACH t IN ARRAY ARRAY['acervo_decisoes', 'acervo_trechos'] LOOP
    SELECT qual, with_check INTO q, c FROM pg_policies WHERE tablename = t AND policyname = 'isolamento';
    IF q IS NULL THEN CONTINUE; END IF;
    EXECUTE format('ALTER POLICY isolamento ON %I USING ((%s) AND NOT usuario_eh_secretaria())', t, q);
    IF c IS NOT NULL THEN
      EXECUTE format('ALTER POLICY isolamento ON %I WITH CHECK ((%s) AND NOT usuario_eh_secretaria())', t, c);
    END IF;
  END LOOP;
END $$;
INSERT INTO schema_migracoes (versao) VALUES ('042_acervo_sem_secretaria.sql');

-- api/migracoes/043_intimacoes_certidao.sql
-- Certidão da comunicação (DJEN): o comprovante OFICIAL em PDF de cada intimação, da API pública do CNJ
-- (GET /api/v1/comunicacao/{hash}/certidao). Baixada sob demanda — quando alguém abre ou baixa a intimação —
-- e arquivada aqui para sempre: é a prova formal da publicação, útil para a contagem do prazo.
-- Não baixamos a certidão de toda comunicação (seria pesado no limite do DJEN e a maioria nunca precisa).
-- Segue a RLS de intimacoes (migracoes/003): fica só no escritório dono.
ALTER TABLE intimacoes
  ADD COLUMN certidao            bytea,          -- o PDF, tal como veio do CNJ (null = ainda não arquivada)
  ADD COLUMN certidao_mime       text,
  ADD COLUMN certidao_sha256     text,
  ADD COLUMN certidao_bytes      integer,
  ADD COLUMN certidao_baixada_em timestamptz,
  ADD COLUMN certidao_erro       text;           -- último erro ao tentar baixar (null = sem erro pendente)

-- Trava: uma vez arquivada, a certidão não é sobrescrita nem apagada (é prova). O resto da linha segue normal
-- (lida_em, cancelada, processo_id etc. continuam podendo mudar).
CREATE OR REPLACE FUNCTION proteger_certidao() RETURNS trigger AS $$
BEGIN
  IF OLD.certidao IS NOT NULL AND (
    NEW.certidao IS DISTINCT FROM OLD.certidao
    OR NEW.certidao_sha256 IS DISTINCT FROM OLD.certidao_sha256
    OR NEW.certidao_baixada_em IS DISTINCT FROM OLD.certidao_baixada_em
  ) THEN
    RAISE EXCEPTION 'Certidão arquivada não pode ser alterada.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_intimacoes_certidao BEFORE UPDATE ON intimacoes
  FOR EACH ROW EXECUTE FUNCTION proteger_certidao();
INSERT INTO schema_migracoes (versao) VALUES ('043_intimacoes_certidao.sql');

-- api/migracoes/044_equipes.sql
-- Equipes do escritório (multi-equipe no painel inteiro, no espírito do Pulso):
-- os setores do atendimento (034: Recepção, Cível & Família, Trabalhista, Financeiro…) passam a valer
-- também para os processos. Quem é de cada equipe fica em equipe_membros; o processo ganha setor_id.
-- A equipe é um recorte de trabalho (filtro do Radar, de prazos e de processos), não uma permissão:
-- quem vê o quê continua sendo decidido por acesso_processos / processo_acessos (008).
-- Numerada 044 para não colidir com 040–043 das PRs abertas (#73, #74, #75).

CREATE TABLE IF NOT EXISTS equipe_membros (
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  setor_id    integer NOT NULL,
  usuario_id  integer NOT NULL,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conta_id, setor_id, usuario_id),
  FOREIGN KEY (conta_id, setor_id) REFERENCES wa_setores (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS equipe_membros_usuario ON equipe_membros (conta_id, usuario_id);

ALTER TABLE processos ADD COLUMN IF NOT EXISTS setor_id integer;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'processos_setor_fk') THEN
    ALTER TABLE processos ADD CONSTRAINT processos_setor_fk
      FOREIGN KEY (conta_id, setor_id) REFERENCES wa_setores (conta_id, id) ON DELETE SET NULL (setor_id);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS processos_setor ON processos (conta_id, setor_id);

ALTER TABLE equipe_membros ENABLE ROW LEVEL SECURITY;
ALTER TABLE equipe_membros FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'equipe_membros' AND policyname = 'isolamento') THEN
    CREATE POLICY isolamento ON equipe_membros USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());
  END IF;
END $$;
INSERT INTO schema_migracoes (versao) VALUES ('044_equipes.sql');

-- api/migracoes/045_jurimetria_valor_causa.sql
-- Jurimetria da carteira: o valor da causa é o único dado que faltava na capa para medir a carteira em dinheiro.
-- O DataJud/MNI traz esse valor; a coleta pelo MNI (que grava valor_causa) está noutra frente e pode entrar depois.
-- IF NOT EXISTS: se a migração do MNI já tiver criado a coluna (mesmo tipo), esta vira um nada; se entrar antes, o MNI
-- a reaproveita. Assim a jurimetria não depende daquela frente para subir.
ALTER TABLE processos ADD COLUMN IF NOT EXISTS valor_causa numeric(16, 2);
INSERT INTO schema_migracoes (versao) VALUES ('045_jurimetria_valor_causa.sql');

-- api/migracoes/046_rls_fail_closed.sql
-- Revisão de segurança (RLS):
-- 1) ve_todos_processos() passa a ser "fail-closed": só é verdade com app.ve_todos = 'on'. Antes, sessão SEM usuário
--    (rotina do servidor) via tudo por omissão; agora a rotina precisa dizer que vê tudo (src/db.js já põe 'on' quando
--    não há usuário). Conexão que não passa por comConta não define nada e não vê processo nenhum.
-- 2) Secretaria: vê a LISTA de processos (número, tribunal, clientes), como as rotas mostram, e deixa de entrar com
--    "vê todos" (app.ve_todos = 'off', app.so_lista = 'on'; src/auth.js contextoProcessos). Prazos, movimentações e
--    intimações continuam visíveis para ela no banco porque o Radar mostra que existem (sem o conteúdo, cortado na
--    rota); o que nenhuma rota dela lê (partes e documentos do PJe) o banco passa a negar, mesmo que uma rota esqueça.
-- (Numerada 046: roda depois de todas as políticas criadas até a 045, em banco novo ou existente.)

CREATE OR REPLACE FUNCTION ve_todos_processos() RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT coalesce(current_setting('app.ve_todos', true), '') = 'on' $$;

CREATE FUNCTION so_lista_processos() RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT coalesce(current_setting('app.so_lista', true), '') = 'on' $$;

-- processos: quem está em "só a lista" enxerga a linha do processo (o conteúdo fica nas outras tabelas)
DO $$
DECLARE q text;
BEGIN
  SELECT qual INTO q FROM pg_policies WHERE tablename = 'processos' AND policyname = 'isolamento';
  EXECUTE format('ALTER POLICY isolamento ON processos USING ((%s) OR (conta_id = conta_atual() AND so_lista_processos()))', q);
END $$;

-- partes e documentos do PJe: somem para quem está em "só a lista" (a regra atual de cada tabela continua e ganha o "e")
DO $$
DECLARE t text; q text; c text;
BEGIN
  FOREACH t IN ARRAY ARRAY['processo_partes', 'processo_documentos'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'isolamento') THEN CONTINUE; END IF;
    SELECT qual, with_check INTO q, c FROM pg_policies WHERE tablename = t AND policyname = 'isolamento';
    EXECUTE format('ALTER POLICY isolamento ON %I USING ((%s) AND NOT so_lista_processos())', t, q);
    IF c IS NOT NULL THEN
      EXECUTE format('ALTER POLICY isolamento ON %I WITH CHECK ((%s) AND NOT so_lista_processos())', t, c);
    END IF;
  END LOOP;
END $$;
INSERT INTO schema_migracoes (versao) VALUES ('046_rls_fail_closed.sql');

-- api/migracoes/047_wa_resumo_processo.sql
-- Resumo de processo que o advogado manda pela tela do processo (avisar-cliente) sai com autor 'equipe' (fica registrado
-- quem mandou), mas é conteúdo jurídico: a marca deixa a caixa de entrada esconder o texto de quem não lê processo
-- (secretaria, quem vê só processos selecionados), como já faz com o resumo da IA/modelo.
ALTER TABLE wa_mensagens ADD COLUMN IF NOT EXISTS resumo_processo boolean NOT NULL DEFAULT false;

-- os já enviados: a auditoria guarda o id da mensagem de cada avisar-cliente
UPDATE wa_mensagens m SET resumo_processo = true
  FROM auditoria a
  WHERE a.acao = 'whatsapp.avisar_cliente' AND a.conta_id = m.conta_id AND a.depois->>'mensagem_id' = m.id::text;
INSERT INTO schema_migracoes (versao) VALUES ('047_wa_resumo_processo.sql');

-- api/migracoes/049_indices_revisao.sql
-- Revisão de desempenho (integração sobre a #76).
-- A lista de processos ordena pelo número de movimentações NÃO vistas de cada processo (subconsulta por linha);
-- o índice parcial de 002 é só por escritório, então cada processo varria todas as suas movimentações.
CREATE INDEX IF NOT EXISTS movimentacoes_novas_processo ON movimentacoes (processo_id) WHERE vista_em IS NULL;
INSERT INTO schema_migracoes (versao) VALUES ('049_indices_revisao.sql');

-- api/migracoes/050_certidao_desempenho.sql
-- Revisão de desempenho da certidão do DJEN (migracoes/043).
--
-- 1) Hora do último erro DEFINITIVO ao baixar a certidão (404 do CNJ, arquivo grande demais): enquanto for recente, o
--    Rito responde com o erro guardado em vez de chamar o CNJ de novo a cada clique (src/intimacoes.js).
ALTER TABLE intimacoes ADD COLUMN IF NOT EXISTS certidao_erro_em timestamptz;

-- 2) A trava da certidão arquivada rodava em TODO UPDATE de intimacoes (inclusive o upsert de cada rodada do DJEN e o
--    "marcar como lida") e comparava o PDF inteiro (bytea, até MB) a cada linha. Agora:
--    • só dispara quando o UPDATE mexe numa coluna da certidão (UPDATE OF ...) E a certidão já está arquivada (WHEN);
--    • compara o que é barato: se o PDF continua lá, o sha256, a hora do arquivamento e o tamanho (octet_length lê o
--      tamanho do cabeçalho do valor, sem descomprimir). O bytea só é comparado nesse caso raro (alguém tentando
--      regravar a certidão), nunca nas atualizações do dia a dia.
CREATE OR REPLACE FUNCTION proteger_certidao() RETURNS trigger AS $$
BEGIN
  IF NEW.certidao IS NULL
    OR NEW.certidao_sha256 IS DISTINCT FROM OLD.certidao_sha256
    OR NEW.certidao_baixada_em IS DISTINCT FROM OLD.certidao_baixada_em
    OR octet_length(NEW.certidao) IS DISTINCT FROM octet_length(OLD.certidao)
    OR NEW.certidao IS DISTINCT FROM OLD.certidao
  THEN
    RAISE EXCEPTION 'Certidão arquivada não pode ser alterada.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_intimacoes_certidao ON intimacoes;
CREATE TRIGGER trg_intimacoes_certidao
  BEFORE UPDATE OF certidao, certidao_sha256, certidao_baixada_em, certidao_mime, certidao_bytes ON intimacoes
  FOR EACH ROW WHEN (OLD.certidao IS NOT NULL) EXECUTE FUNCTION proteger_certidao();
INSERT INTO schema_migracoes (versao) VALUES ('050_certidao_desempenho.sql');

-- api/migracoes/051_peticionamento.sql
-- Peticionamento pelo Rito (src/peticionar.js e src/rotas-peticoes.js): a petição intermediária e os anexos (PDF)
-- ficam em rascunho; o advogado protocola com o certificado A1 dele, pelo MNI do tribunal (entregarManifestacaoProcessual),
-- e o protocolo e o recibo devolvidos pelo tribunal ficam guardados.
-- Situações: rascunho → enviando → protocolada | recusada (o tribunal respondeu que não aceitou; pode corrigir e
-- mandar de novo) | incerta (a conexão caiu depois do envio: só manda de novo quem conferir no PJe que não entrou).
-- Quem vê: quem vê o processo (mesma regra da RLS dos processos), nunca a secretaria.

CREATE TABLE IF NOT EXISTS peticoes (
  id              serial PRIMARY KEY,
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  processo_id     integer NOT NULL,
  titulo          text NOT NULL CHECK (length(titulo) BETWEEN 1 AND 200),
  situacao        text NOT NULL DEFAULT 'rascunho' CHECK (situacao IN ('rascunho', 'enviando', 'protocolada', 'recusada', 'incerta')),
  criado_por      integer,
  protocolado_por integer,
  protocolo       text,
  data_protocolo  timestamptz,
  mensagem        text,
  recibo          bytea,
  tentativas      integer NOT NULL DEFAULT 0,
  enviado_em      timestamptz,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  atualizado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por),
  FOREIGN KEY (conta_id, protocolado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (protocolado_por)
);
CREATE INDEX IF NOT EXISTS peticoes_processo ON peticoes (conta_id, processo_id, id DESC);

-- ordem 0 = a petição; 1..n = anexos (vão como documentos vinculados à petição)
CREATE TABLE IF NOT EXISTS peticao_arquivos (
  id              serial PRIMARY KEY,
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  peticao_id      integer NOT NULL,
  ordem           integer NOT NULL CHECK (ordem BETWEEN 0 AND 30),
  nome            text NOT NULL CHECK (length(nome) BETWEEN 1 AND 200),
  descricao       text NOT NULL CHECK (length(descricao) BETWEEN 1 AND 200),
  tipo_documento  text NOT NULL CHECK (tipo_documento ~ '^[0-9A-Za-z._-]{1,20}$'),
  mimetype        text NOT NULL DEFAULT 'application/pdf' CHECK (mimetype = 'application/pdf'),
  tamanho         integer NOT NULL,
  sha256          text NOT NULL,
  conteudo        bytea NOT NULL,
  UNIQUE (conta_id, peticao_id, ordem),
  FOREIGN KEY (conta_id, peticao_id) REFERENCES peticoes (conta_id, id) ON DELETE CASCADE
);

ALTER TABLE peticoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE peticoes FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON peticoes
  USING (conta_id = conta_atual() AND NOT usuario_eh_secretaria() AND EXISTS (SELECT 1 FROM processos p WHERE p.id = peticoes.processo_id))
  WITH CHECK (conta_id = conta_atual() AND NOT usuario_eh_secretaria() AND EXISTS (SELECT 1 FROM processos p WHERE p.id = peticoes.processo_id));

ALTER TABLE peticao_arquivos ENABLE ROW LEVEL SECURITY;
ALTER TABLE peticao_arquivos FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON peticao_arquivos
  USING (conta_id = conta_atual() AND EXISTS (SELECT 1 FROM peticoes x WHERE x.id = peticao_arquivos.peticao_id))
  WITH CHECK (conta_id = conta_atual() AND EXISTS (SELECT 1 FROM peticoes x WHERE x.id = peticao_arquivos.peticao_id));


-- o protocolo entra no registro de acessos ao MNI
ALTER TABLE mni_acessos DROP CONSTRAINT IF EXISTS mni_acessos_acao_check;
ALTER TABLE mni_acessos ADD CONSTRAINT mni_acessos_acao_check CHECK (acao IN ('consulta', 'documento', 'teste', 'peticao'));
INSERT INTO schema_migracoes (versao) VALUES ('051_peticionamento.sql');

-- api/migracoes/052_peticoes_prazo_conferencia.sql
-- Peticionamento, segunda etapa (src/rotas-peticoes.js):
--   • a petição pode cumprir um prazo do processo: protocolada, o prazo vira "cumprido" na data do protocolo;
--   • quem assinou (titular e validade do certificado) fica registrado com o protocolo;
--   • cada PDF guarda o número de páginas e os avisos da conferência (sem texto pesquisável, já assinado...).

ALTER TABLE peticoes ADD COLUMN IF NOT EXISTS prazo_id integer;
ALTER TABLE peticoes ADD COLUMN IF NOT EXISTS assinante jsonb;
ALTER TABLE peticoes DROP CONSTRAINT IF EXISTS peticoes_prazo_fk;
ALTER TABLE peticoes ADD CONSTRAINT peticoes_prazo_fk FOREIGN KEY (conta_id, prazo_id) REFERENCES prazos (conta_id, id) ON DELETE SET NULL (prazo_id);
CREATE INDEX IF NOT EXISTS peticoes_fila ON peticoes (conta_id, situacao, id DESC);

ALTER TABLE peticao_arquivos ADD COLUMN IF NOT EXISTS paginas integer;
ALTER TABLE peticao_arquivos ADD COLUMN IF NOT EXISTS avisos text[] NOT NULL DEFAULT '{}';
INSERT INTO schema_migracoes (versao) VALUES ('052_peticoes_prazo_conferencia.sql');

-- api/migracoes/053_cargos_numeros_chat_cronograma.sql
-- Cargos, números de WhatsApp por equipe, chat da equipe e cronograma do processo (modelo do Zapflow, no Rito).
--
-- 1. cargos: o escritório cria os seus (Recepcionista, Estagiário, Financeiro...). Cada cargo tem um papel de base
--    (advogado | estagiario | secretaria: é o que a RLS de processos já entende) e, por cima dele, o que cada tela
--    pode: ver / criar / editar / apagar por módulo, ações especiais, alcance das conversas do WhatsApp e se vê
--    valores em R$. O cargo só RESTRINGE o papel, nunca amplia (src/cargos.js confere cada rota no servidor).
-- 2. wa_numeros: o escritório pode ter vários números. Cada um tem o próprio provedor, credenciais cifradas e token
--    de webhook, e atende as equipes ligadas a ele (wa_numero_setores). A conversa guarda por qual número chegou.
-- 3. chat_mensagens: a equipe conversando sem WhatsApp. Salas: escritorio, eq:<equipe>, dm:<a>:<b>. Texto cifrado.
-- 4. processo_etapas: cronograma do processo (etapas com duração, prevista, realizada e prometida ao cliente).

CREATE TABLE IF NOT EXISTS cargos (
  id            serial PRIMARY KEY,
  conta_id      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  nome          text NOT NULL CHECK (length(nome) BETWEEN 1 AND 60),
  cor           text NOT NULL DEFAULT '#3f3f46' CHECK (cor ~ '^#[0-9a-fA-F]{6}$'),
  descricao     text CHECK (descricao IS NULL OR length(descricao) <= 300),
  papel_base    text NOT NULL CHECK (papel_base IN ('advogado', 'estagiario', 'secretaria')),
  nivel         integer NOT NULL DEFAULT 5 CHECK (nivel BETWEEN 2 AND 9),
  permissoes    jsonb NOT NULL DEFAULT '{}'::jsonb,
  criado_por    integer,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS cargos_nome_idx ON cargos (conta_id, lower(nome));

ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS cargo_id integer;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'usuarios_cargo_fk') THEN
    ALTER TABLE usuarios ADD CONSTRAINT usuarios_cargo_fk
      FOREIGN KEY (conta_id, cargo_id) REFERENCES cargos (conta_id, id) ON DELETE SET NULL (cargo_id);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS wa_numeros (
  id             serial PRIMARY KEY,
  conta_id       integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  nome           text NOT NULL CHECK (length(nome) BETWEEN 1 AND 60),
  cor            text NOT NULL DEFAULT '#3f3f46' CHECK (cor ~ '^#[0-9a-fA-F]{6}$'),
  telefone       text CHECK (telefone IS NULL OR telefone ~ '^[0-9]{8,15}$'),
  provedor       text NOT NULL DEFAULT 'simulador' CHECK (provedor IN ('simulador', 'meta', 'evolution', 'waha', 'zapi', 'uazapi')),
  config         jsonb NOT NULL DEFAULT '{}'::jsonb,   -- campos do provedor; os secretos só como *_cifrado
  webhook_token  text,
  ativo          boolean NOT NULL DEFAULT true,
  conectado      boolean NOT NULL DEFAULT false,
  criado_em      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS wa_numeros_nome_idx ON wa_numeros (conta_id, lower(nome));

CREATE TABLE IF NOT EXISTS wa_numero_setores (
  conta_id   integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  numero_id  integer NOT NULL,
  setor_id   integer NOT NULL,
  PRIMARY KEY (conta_id, numero_id, setor_id),
  FOREIGN KEY (conta_id, numero_id) REFERENCES wa_numeros (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, setor_id) REFERENCES wa_setores (conta_id, id) ON DELETE CASCADE
);

-- webhook de cada número: sem RLS (como wa_webhook_rotas), acha escritório e número pelo SHA-256 do token
CREATE TABLE IF NOT EXISTS wa_numero_rotas (
  token_hash  text PRIMARY KEY,
  conta_id    integer NOT NULL REFERENCES contas(id) ON DELETE CASCADE,
  numero_id   integer NOT NULL,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, numero_id)
);

ALTER TABLE wa_conversas ADD COLUMN IF NOT EXISTS numero_id integer;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wa_conversas_numero_fk') THEN
    ALTER TABLE wa_conversas ADD CONSTRAINT wa_conversas_numero_fk
      FOREIGN KEY (conta_id, numero_id) REFERENCES wa_numeros (conta_id, id) ON DELETE SET NULL (numero_id);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS wa_conversas_numero ON wa_conversas (conta_id, numero_id);

CREATE TABLE IF NOT EXISTS chat_mensagens (
  id          bigserial PRIMARY KEY,
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  sala        text NOT NULL CHECK (sala ~ '^(escritorio|eq:[0-9]+|dm:[0-9]+:[0-9]+)$'),
  autor_id    integer NOT NULL,
  texto       text NOT NULL,      -- cifrado (src/segredos.js, contexto chat:conta:<id>:<sala>)
  criado_em   timestamptz NOT NULL DEFAULT now(),
  apagada_em  timestamptz,
  FOREIGN KEY (conta_id, autor_id) REFERENCES usuarios (conta_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS chat_mensagens_sala ON chat_mensagens (conta_id, sala, id DESC);

CREATE TABLE IF NOT EXISTS chat_lidos (
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  sala        text NOT NULL,
  usuario_id  integer NOT NULL,
  ultimo_id   bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (conta_id, sala, usuario_id),
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE CASCADE
);

ALTER TABLE processos ADD COLUMN IF NOT EXISTS cronograma_inicio date;
CREATE TABLE IF NOT EXISTS processo_etapas (
  id               serial PRIMARY KEY,
  conta_id         integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  processo_id      integer NOT NULL,
  ordem            integer NOT NULL DEFAULT 0,
  nome             text NOT NULL CHECK (length(nome) BETWEEN 1 AND 120),
  duracao_dias     integer NOT NULL DEFAULT 30 CHECK (duracao_dias BETWEEN 0 AND 3650),
  paralela         boolean NOT NULL DEFAULT false,
  data_planejada   date,      -- a do plano inicial: nunca muda depois de calculada
  data_prevista    date,      -- a esperada agora (recalculada)
  prevista_fixada  date,      -- mudada à mão (com motivo): empurra as seguintes
  data_realizada   date,
  data_prometida   date,      -- o que foi dito ao cliente
  status           text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'andamento', 'concluida')),
  motivo           text CHECK (motivo IS NULL OR length(motivo) <= 300),
  criado_em        timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS processo_etapas_proc ON processo_etapas (conta_id, processo_id, ordem);

-- isolamento por escritório (FORCE: nem o dono da tabela escapa)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cargos', 'wa_numeros', 'wa_numero_setores', 'chat_mensagens', 'chat_lidos'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'isolamento') THEN
      EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
    END IF;
  END LOOP;
END $$;

-- etapas seguem o processo (quem não vê o processo não vê o cronograma) e somem para quem está em "só a lista"
ALTER TABLE processo_etapas ENABLE ROW LEVEL SECURITY;
ALTER TABLE processo_etapas FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'processo_etapas' AND policyname = 'isolamento') THEN
    CREATE POLICY isolamento ON processo_etapas
      USING (conta_id = conta_atual() AND NOT so_lista_processos() AND EXISTS (SELECT 1 FROM processos p WHERE p.id = processo_etapas.processo_id))
      WITH CHECK (conta_id = conta_atual() AND NOT so_lista_processos() AND EXISTS (SELECT 1 FROM processos p WHERE p.id = processo_etapas.processo_id));
  END IF;
END $$;
INSERT INTO schema_migracoes (versao) VALUES ('053_cargos_numeros_chat_cronograma.sql');

-- api/migracoes/054_notificacoes_e_perfil.sql
-- Notificações (o sino do topo): são os itens do Radar. Aqui fica só o que cada pessoa já leu.
-- A chave é o item + a data dele ("prazo:12|2026-12-09"): se o mesmo item muda (nova movimentação), volta a notificar.
CREATE TABLE IF NOT EXISTS notificacoes_lidas (
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  usuario_id  integer NOT NULL,
  chave       text NOT NULL CHECK (length(chave) <= 200),
  lida_em     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conta_id, usuario_id, chave),
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS notificacoes_lidas_quando ON notificacoes_lidas (lida_em);

ALTER TABLE notificacoes_lidas ENABLE ROW LEVEL SECURITY;
ALTER TABLE notificacoes_lidas FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'notificacoes_lidas' AND policyname = 'isolamento') THEN
    CREATE POLICY isolamento ON notificacoes_lidas USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());
  END IF;
END $$;

-- Minha conta: a pessoa troca os próprios dados (nome, e-mail, OAB, telefone e foto). A foto é pequena
-- (o painel reduz para 256 px antes de enviar) e fica como data URL de imagem; o servidor só aceita PNG, JPEG ou WebP.
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS telefone text CHECK (telefone IS NULL OR length(telefone) <= 30);
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS foto text CHECK (foto IS NULL OR length(foto) <= 400000);
INSERT INTO schema_migracoes (versao) VALUES ('054_notificacoes_e_perfil.sql');

-- api/migracoes/055_site_do_escritorio.sql
-- Site do escritório (a landing): textos e fotos que o responsável preenche em Configurações › Site.
-- A landing lê pela rota pública /api/publico/site/:conta (só o que está aqui; nada de cliente nem processo).
CREATE TABLE IF NOT EXISTS site_escritorio (
  conta_id      integer PRIMARY KEY DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  dados         jsonb NOT NULL DEFAULT '{}'::jsonb,
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS site_fotos (
  conta_id      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  slot          text NOT NULL CHECK (slot ~ '^foto-[1-7](-celular)?$'),
  tipo          text NOT NULL CHECK (tipo IN ('image/jpeg', 'image/png', 'image/webp')),
  dados         bytea NOT NULL CHECK (length(dados) <= 3145728),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conta_id, slot)
);
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['site_escritorio', 'site_fotos'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'isolamento') THEN
      EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
    END IF;
  END LOOP;
END $$;
INSERT INTO schema_migracoes (versao) VALUES ('055_site_do_escritorio.sql');

-- api/migracoes/056_assistente_atendimento.sql
-- Assistente de atendimento de novos contatos (src/triagem.js): configuração por escritório, a conversa de triagem
-- de cada contato e o funil dos leads (etapa, área, resumo, urgência e temperatura, só para a equipe).
-- Desligado por padrão (triagem_config.dados.ativo): sem ligar, o atendimento segue a regra de sempre.
CREATE TABLE IF NOT EXISTS triagem_config (
  conta_id      integer PRIMARY KEY DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  dados         jsonb NOT NULL DEFAULT '{}'::jsonb,
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS triagens (
  id             serial PRIMARY KEY,
  conta_id       integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  conversa_id    integer NOT NULL,
  lead_id        integer,
  etapa          text NOT NULL DEFAULT 'inicio' CHECK (etapa IN ('inicio', 'conversa', 'documentos', 'agendar', 'concluida', 'equipe')),
  area           text,
  estado         jsonb NOT NULL DEFAULT '{}'::jsonb,   -- o que foi entendido da conversa (respostas, fatos, relatos...)
  compromisso_id integer,
  urgente        boolean NOT NULL DEFAULT false,
  motivo_equipe  text,
  criado_em      timestamptz NOT NULL DEFAULT now(),
  atualizado_em  timestamptz NOT NULL DEFAULT now(),
  concluida_em   timestamptz,
  FOREIGN KEY (conta_id, lead_id) REFERENCES leads (conta_id, id) ON DELETE SET NULL (lead_id)
);
CREATE INDEX IF NOT EXISTS triagens_conversa ON triagens (conta_id, conversa_id, id DESC);

ALTER TABLE leads ADD COLUMN IF NOT EXISTS funil text NOT NULL DEFAULT 'novo';
ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_funil_check;
ALTER TABLE leads ADD CONSTRAINT leads_funil_check CHECK (funil IN ('novo', 'triagem', 'qualificado', 'reuniao', 'equipe', 'cliente', 'perdido'));
ALTER TABLE leads ADD COLUMN IF NOT EXISTS area text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS resumo text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS urgente boolean NOT NULL DEFAULT false;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS temperatura text;
ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_temperatura_check;
ALTER TABLE leads ADD CONSTRAINT leads_temperatura_check CHECK (temperatura IS NULL OR temperatura IN ('quente', 'morno', 'frio'));
ALTER TABLE leads ADD COLUMN IF NOT EXISTS temperatura_motivos jsonb;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS documentos_recebidos integer NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS leads_funil ON leads (conta_id, funil, ultima_entrada_em);

-- a reunião marcada pelo assistente fica ligada ao lead
ALTER TABLE compromissos ADD COLUMN IF NOT EXISTS lead_id integer;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['triagem_config', 'triagens'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'isolamento') THEN
      EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
    END IF;
  END LOOP;
END $$;
INSERT INTO schema_migracoes (versao) VALUES ('056_assistente_atendimento.sql');

-- api/migracoes/057_conversa_com_assistente.sql
-- Conversa que o assistente de atendimento (src/triagem.js) está conduzindo. Mesmo número de WhatsApp, mas fora das
-- filas da equipe: aparece em Assistente › Conversas e no filtro "Assistente" do WhatsApp. Volta para a fila quando o
-- assistente passa para a equipe, marca a reunião, ou alguém da equipe assume ou responde.
ALTER TABLE wa_conversas ADD COLUMN IF NOT EXISTS com_assistente boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS wa_conversas_assistente ON wa_conversas (conta_id) WHERE com_assistente;
INSERT INTO schema_migracoes (versao) VALUES ('057_conversa_com_assistente.sql');

-- Instalação de um escritório. O código é lido apenas durante a ativação.
CREATE UNIQUE INDEX um_escritorio ON contas ((true));
CREATE TABLE ativacao (codigo text NOT NULL);
INSERT INTO ativacao VALUES (replace(gen_random_uuid()::text, '-', ''));
CREATE TABLE arquivos_privados (
  conta_id integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  caminho text NOT NULL,
  conteudo bytea NOT NULL CHECK (octet_length(conteudo) BETWEEN 1 AND 16777216),
  PRIMARY KEY (conta_id, caminho)
);
ALTER TABLE arquivos_privados ENABLE ROW LEVEL SECURITY;
ALTER TABLE arquivos_privados FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON arquivos_privados USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());
CREATE TABLE tentativas_rito (chave text PRIMARY KEY, ate timestamptz NOT NULL, quantidade int NOT NULL);
REVOKE ALL ON ALL TABLES IN SCHEMA rito FROM public, anon, authenticated, service_role;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA rito FROM public, anon, authenticated, service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA rito FROM public, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA rito TO rito_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA rito TO rito_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA rito TO rito_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA rito TO rito_app;
DO $permissoes$
DECLARE tab record;
BEGIN
  FOR tab IN SELECT c.relname AS nome, obj_description(c.oid, 'pg_class') AS descricao
      FROM pg_class c WHERE c.relnamespace = 'rito'::regnamespace AND c.relkind = 'r'
  LOOP
    IF tab.descricao LIKE 'somente-inclusao%' THEN
      EXECUTE format('REVOKE UPDATE,DELETE,TRUNCATE ON rito.%I FROM rito_app',tab.nome);
    ELSIF tab.descricao LIKE 'somente-leitura%' THEN
      EXECUTE format('REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON rito.%I FROM rito_app',tab.nome);
    END IF;
  END LOOP;
END $permissoes$;
REVOKE UPDATE ON arquivos_privados FROM rito_app;
REVOKE INSERT, UPDATE, DELETE ON ativacao FROM rito_app;
ALTER ROLE rito_app SET search_path TO rito, pg_catalog;
ALTER ROLE rito_app SET timezone TO 'America/Sao_Paulo';
ALTER ROLE rito_app SET statement_timeout TO '30s';
ALTER ROLE rito_app SET idle_in_transaction_session_timeout TO '60s';
COMMIT;
SELECT (SELECT count(*) FROM rito.schema_migracoes) AS migracoes,
       (SELECT count(*) FROM pg_tables WHERE schemaname='rito') AS tabelas,
       has_schema_privilege('anon', 'rito', 'USAGE') AS acesso_anonimo;
