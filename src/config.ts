import "dotenv/config";

function required(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (value === undefined || value === "") {
    throw new Error(`Variavel de ambiente obrigatoria ausente: ${name}`);
  }
  return value;
}

function optionalInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = parseInt(raw, 10);
  return Number.isNaN(parsed) ? fallback : parsed;
}

function nonNegativeInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Variavel ${name} deve ser um inteiro maior ou igual a zero`);
  }
  return value;
}

export const config = {
  tabletCloud: {
    baseUrl: required("TABLETCLOUD_BASE_URL", "https://api.tabletcloud.com.br"),
    // Fluxo OAuth2 password grant (POST /token) - ver https://api.tabletcloud.com.br/Help
    username: required("TABLETCLOUD_USERNAME"),
    password: required("TABLETCLOUD_PASSWORD"),
    clientId: required("TABLETCLOUD_CLIENT_ID"),
    clientSecret: required("TABLETCLOUD_CLIENT_SECRET"),
    // Vazio = descobre automaticamente todas as filiais da conta via GET /filial/get
    filiais: (process.env.TABLETCLOUD_FILIAIS ?? "")
      .split(",")
      .map((f) => f.trim())
      .filter(Boolean),
    // Quantos lotes de filiais sao buscados em paralelo na TabletCloud (nao documentado
    // limite de rate-limit; usado pra nao estourar o tempo do ciclo de sync com muitas filiais).
    concurrency: optionalInt("TABLETCLOUD_CONCURRENCY", 2),
  },
  polgo: {
    baseUrl: required("POLGO_BASE_URL", "https://testews.polgo.com.br/polgo"),
    usuario: required("POLGO_USUARIO"),
    senha: required("POLGO_SENHA"),
    campanha: {
      ano: optionalInt("POLGO_CAMPANHA_ANO", new Date().getFullYear()),
      identificacao: required("POLGO_CAMPANHA_IDENTIFICACAO"),
      // Janela valida de datas de venda aceita pela campanha (a propria Polgo rejeita
      // fora disso com "Documento fiscal fora do prazo"); filtramos antes de enviar
      // pra nao desperdicar requisicoes e nao inflar o contador de erros com vendas
      // legitimamente anteriores/posteriores a campanha (ex: cupons de teste antigos).
      inicio: required("POLGO_CAMPANHA_INICIO", "2026-11-01"),
      fim: required("POLGO_CAMPANHA_FIM", "2026-12-31"),
    },
  },
  sync: {
    cron: process.env.SYNC_CRON || "*/30 * * * *",
    // Desliga o node-cron interno quando um scheduler externo (ex: cron-job.org batendo
    // em /sync/trigger) ja cobre o mesmo agendamento - evita os dois dispararem juntos
    // e colidirem (um deles toma 409 "ja em execucao").
    internalCronEnabled: (process.env.SYNC_INTERNAL_CRON_ENABLED ?? "true") === "true",
    // URL publica do proprio servico (ex: https://api-pdv.exemplo.com.br/health). Enquanto
    // uma sincronizacao esta em andamento, o processo faz um GET nela a cada poucos
    // segundos. Motivo: a Hostinger (e hospedagens Node gerenciadas parecidas) encerra
    // o processo quando nao ha requisicoes HTTP de entrada por ~30-40s - e o /sync/trigger
    // responde 202 na hora, entao um ciclo longo (Polgo lenta, backlog) morre no meio.
    // Vazio = desativado.
    keepAliveUrl: process.env.SYNC_KEEPALIVE_URL ?? "",
    keepAliveIntervalMs: optionalInt("SYNC_KEEPALIVE_INTERVAL_MS", 10_000),
    initialLookbackDays: optionalInt("SYNC_INITIAL_LOOKBACK_DAYS", 1),
    // Quantos minutos antes do cursor cada ciclo volta a buscar, pra pegar cupons editados
    // depois de impressos (ex: CPF incluido no PDV) quando a edicao passa da meia-noite.
    editLookbackMinutes: nonNegativeInt("SYNC_EDIT_LOOKBACK_MINUTES", 60),
    // Reconciliacao: a TabletCloud so filtra por dia e o cursor nunca volta a um dia ja
    // passado, entao venda que aparece na listagem depois que o cursor saiu do dia (ex:
    // recebida a tarde) se perdia. A cada intervalo, reprocessa os ultimos N dias inteiros.
    reconcileDays: optionalInt("SYNC_RECONCILE_DAYS", 3),
    // Roda no maximo uma vez por dia, a partir desta hora (America/Sao_Paulo): a TabletCloud
    // so filtra por dia e cada reconciliacao relê os ultimos dias inteiros de todas as filiais.
    reconcileHour: nonNegativeInt("SYNC_RECONCILE_HOUR", 3),
    // Intervalo minimo entre ciclos disparados por cron/scheduler externo. A TabletCloud so
    // filtra por dia inteiro, entao cada ciclo relê o dia todo de todas as filiais; este
    // limite protege a API mesmo que o scheduler externo seja configurado com frequencia alta.
    // POST /sync/trigger?force=true ignora o limite. 0 desativa.
    minIntervalMinutes: nonNegativeInt("SYNC_MIN_INTERVAL_MINUTES", 30),
    runOnStartup: (process.env.SYNC_RUN_ON_STARTUP ?? "true") === "true",
    // Quantos cupons sao processados em paralelo por vez (mapeamento local + leitura/escrita
    // no MySQL). NAO controla a taxa de chamadas a Polgo - isso e' feito a parte pelo
    // RateLimiter interno do PolgoClient (2 req/s), entao subir esse valor so acelera o
    // processamento dos ~98% de cupons que nunca chegam a chamar a Polgo (sem CPF/CNPJ).
    concurrency: optionalInt("SYNC_CONCURRENCY", 20),
  },
  server: {
    port: optionalInt("PORT", 3000),
    adminApiKey: required("ADMIN_API_KEY", "troque_esta_chave"),
  },
  database: {
    // MySQL (nao arquivo local): hospedagens gerenciadas tipo a Hostinger nao
    // persistem disco local entre deploys, entao o estado do sync (cursor +
    // status de cada cupom) precisa morar em algo externo ao container.
    host: required("DB_HOST", "localhost"),
    port: optionalInt("DB_PORT", 3306),
    name: required("DB_NAME"),
    user: required("DB_USER"),
    password: required("DB_PASSWORD"),
  },
  logLevel: process.env.LOG_LEVEL || "info",
};
