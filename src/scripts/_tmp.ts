import { TabletCloudClient } from "../clients/tabletCloudClient";
import { PolgoClient } from "../clients/polgoClient";
import { mapCupomToDocumentoFiscal, UnidentifiedConsumerError, ForaDoPrazoDaCampanhaError } from "../mappers/cupomToDocumentoFiscal";
import { isCancelled } from "../services/syncService";
import { TabletCloudCupom } from "../types/tabletCloud";
const enviar = process.argv.includes("--enviar");
(async () => {
  const tc = new TabletCloudClient(); const polgo = new PolgoClient();
  const filiais = await tc.resolveFiliais(); const cnpj = await tc.getCnpjPorFilial();
  const naPolgo = new Set<string>();
  const dias = ["2026-11-01","2026-11-02","2026-11-03","2026-11-04","2026-11-05"];
  for (const d of dias) {
    for (let pg = 1; ; pg++) {
      const r: any = await polgo.listarDocumentosFiscais({ anoCampanha: "2026", identificacaoCampanha: process.env.POLGO_CAMPANHA_IDENTIFICACAO ?? "",
        dataInicioEmissao: `${d} 00:00:00`, dataFimEmissao: `${d} 23:59:59` }, 100, pg);
      for (const x of r.retorno ?? []) { naPolgo.add(String(x.cabecalho?.numeroIdentificacao)); naPolgo.add(String(x.cabecalho?.coo)); }
      if (pg >= (r.paginas ?? 1)) break;
    }
  }
  console.log("docs na Polgo:", naPolgo.size);
  const faltando: { c: TabletCloudCupom; payload: any }[] = [];
  const stats: Record<string, number> = {};
  const inc = (k: string) => (stats[k] = (stats[k] ?? 0) + 1);
  const ini = new Date("2026-11-01T00:00:00"), fim = new Date("2026-11-05T00:00:00");
  await tc.getCuponsInRange(ini, fim, filiais, async (pag) => {
    for (const c of pag) {
      inc("lidos");
      if (isCancelled(c)) { inc("estornado"); continue; }
      const cn = cnpj.get(String(c.loja_id));
      if (!cn) { inc("semCnpj"); continue; }
      try {
        const p = mapCupomToDocumentoFiscal(c, cn);
        if (naPolgo.has(p.numeroDocumento)) { inc("jaNaPolgo"); continue; }
        faltando.push({ c, payload: p }); inc("faltando");
      } catch (e) {
        if (e instanceof UnidentifiedConsumerError) inc("semCpf");
        else if (e instanceof ForaDoPrazoDaCampanhaError) inc("foraJanela");
        else throw e;
      }
    }
  });
  console.log(stats);
  console.log("faltando:", faltando.map((f) => `${f.c.venda_id}/${f.c.loja_id}/${f.c.dtmovimento.slice(0,10)}`).join(" "));
  if (enviar) {
    let ok = 0, jaIns = 0, err = 0;
    for (const f of faltando) {
      try { await polgo.inserirDocumentoFiscal(f.payload); ok++; }
      catch (e: any) { const m = JSON.stringify(e?.response?.data ?? e.message); if (/j[aá] inserido/i.test(m)) jaIns++; else { err++; console.log("ERRO", f.c.venda_id, m.slice(0,200)); } }
    }
    console.log({ enviados: ok, jaInseridos: jaIns, erros: err });
  }
  process.exit(0);
})().catch((e) => { console.log("ERR", e.message); process.exit(1); });
