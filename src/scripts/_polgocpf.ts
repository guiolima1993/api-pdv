import { PolgoClient } from "../clients/polgoClient";
import { config } from "../config";

const cpf = process.argv[2];
const dias = process.argv.slice(3);
(async () => {
  const polgo = new PolgoClient();
  for (const d of dias) {
    let total = 0;
    for (let pagina = 1; ; pagina++) {
      const r = (await polgo.listarDocumentosFiscais(
        {
          anoCampanha: String(config.polgo.campanha.ano),
          identificacaoCampanha: config.polgo.campanha.identificacao,
          dataInicioEmissao: `${d} 00:00:00`,
          dataFimEmissao: `${d} 23:59:59`,
        },
        100,
        pagina
      )) as { retorno?: any[]; paginas?: number };
      for (const doc of r.retorno ?? []) {
        total++;
        if (JSON.stringify(doc).includes(cpf)) console.log("POLGO", d, JSON.stringify(doc).slice(0, 1500));
      }
      if (pagina >= (r.paginas ?? 1)) break;
    }
    console.log(`Polgo ${d}: ${total} docs`);
  }
  process.exit(0);
})().catch((e) => { console.log("ERR", e?.response?.status, e?.response?.data ?? e.message); process.exit(1); });
