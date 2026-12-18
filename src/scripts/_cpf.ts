import { TabletCloudClient } from "../clients/tabletCloudClient";
import { PolgoClient } from "../clients/polgoClient";
import { config } from "../config";
import { getSyncedCupom } from "../db";
import { getCpfConsumidor, mapCupomToDocumentoFiscal } from "../mappers/cupomToDocumentoFiscal";

const cpf = process.argv[2];
const data = process.argv[3];
(async () => {
  const tc = new TabletCloudClient();
  const filiais = await tc.resolveFiliais();
  const cnpj = await tc.getCnpjPorFilial();
  const dia = new Date(`${data}T12:00:00`);
  let lidos = 0;
  const achados: any[] = [];
  await tc.getCuponsInRange(dia, dia, filiais, async (pag) => {
    for (const c of pag) {
      lidos++;
      const json = JSON.stringify(c);
      if (json.replace(/\D/g, "").includes(cpf) || json.includes(cpf)) achados.push(c);
    }
  });
  console.log(`lidos ${lidos}, achados ${achados.length}`);
  for (const c of achados) {
    console.log("---- venda", c.venda_id, "filial", c.loja_id, "dtmovimento", c.dtmovimento, "dtrecebimento", c.dtrecebimento, "valor", c.valortotal);
    console.log("isestornado", c.isestornado, "iscancelado", c.iscancelado);
    console.log("clientes", JSON.stringify(c.clientes));
    console.log("notas", JSON.stringify(c.notas?.map((n: any) => ({ ...n, xml: undefined }))));
    console.log("getCpfConsumidor", getCpfConsumidor(c));
    try {
      const p = mapCupomToDocumentoFiscal(c, cnpj.get(String(c.loja_id)) ?? "");
      console.log("mapper OK numeroDocumento", p.numeroDocumento);
    } catch (e: any) {
      console.log("mapper ERRO", e.message);
    }
    try {
      console.log("DB", JSON.stringify(await getSyncedCupom(c.venda_id, c.loja_id)));
    } catch (e: any) {
      console.log("DB indisponivel", e.message);
    }
  }
  process.exit(0);
})().catch((e) => { console.log("ERR", e?.response?.status, e?.response?.data ?? e.message); process.exit(1); });
void PolgoClient; void config;
