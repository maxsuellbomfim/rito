# Recuperação da instalação do Rito na Vercel

A instalação hospedada guarda os bytes no PostgreSQL em rito.arquivos_privados. Com o esquema rito detectado, o comando de backup exporta somente esse esquema e ignora a pasta local. O pacote não inclui os papéis do cluster, as variáveis da Vercel, o site ou a configuração do Supabase.

## Cópia fora do projeto

1. Em máquina confiável com disco criptografado, instale Node, tar, psql, pg_dump e pg_restore compatíveis com a versão do servidor. Trabalhe na pasta api do repositório atualizado.
2. Injete pelo gerenciador de segredos RITO_BACKUP_SCHEMA=rito, BACKUP_DATABASE_URL e RITO_CHAVE_BACKUP. Use conexão direta ou por sessão com TLS verificado, credencial de manutenção autorizada a ler todas as linhas e uma chave aleatória exclusiva de pelo menos 32 bytes codificada em base64. Guarde a chave separadamente. Nunca use a conta restrita da aplicação para a cópia. Não grave segredos no repositório.
3. Execute `npm run backup`. Exija código de saída zero e confira a contagem de documentos. Transfira o arquivo .ritobkp para armazenamento privado fora do projeto, com histórico de versões. Preserve a cópia anterior até testar a nova.

## Ensaio de recuperação

1. Use um PostgreSQL isolado e vazio, sem acesso da aplicação e sem envio de mensagens. Prepare previamente o papel rito_app com NOLOGIN e NOBYPASSRLS para as permissões do esquema. A restauração recusa bancos que já contenham tabelas, inclusive as internas de um projeto Supabase.
2. Em uma sessão nova, aponte BACKUP_DATABASE_URL exclusivamente para o destino vazio, defina DOCS_PASTA para um diretório temporário vazio e injete a mesma chave e RITO_BACKUP_SCHEMA=rito. Confira o destino antes de executar `npm run restaurar -- caminho/arquivo.ritobkp`.
3. Se houver erro na conferência após a restauração, o banco de ensaio pode já estar preenchido. Descarte apenas o ambiente de ensaio e investigue antes de repetir em outro destino vazio.
4. Confira contagens de contas, clientes, processos e documentos na data da cópia. Verifique permissões, isolamento entre contas e search_path rito,pg_catalog para a aplicação. Teste login e download em ambiente isolado sem rotinas externas. Registre data e resultado. O ensaio não promove o destino para produção.

Este procedimento é manual. Antes do uso com dados reais, defina destino, retenção, periodicidade e responsável pela recuperação.
