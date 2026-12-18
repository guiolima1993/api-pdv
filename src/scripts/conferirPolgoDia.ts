// Script local de uso manual (somente leitura): confere, para um dia, quais cupons que o
// nosso mapper considera aptos NAO estao na lista de documentos da Polgo. Serve para achar
// vendas "represadas" (aptas na TabletCloud mas que nunca chegaram na Polgo). Nao grava
// no MySQL nem envia nada.
//
// Uso:
//   npx ts-node --transpile-only src/scripts/conferirPolgoDia.ts --data=YYYY-MM-DD
import { PolgoClient } from "../clients/polgoClient";
import { TabletCloudClient } from "../clients/tabletCloudClient";
import { config } from "../config";
import { mapCupomToDocumentoFiscal } from "../mappers/cupomToDocumentoFiscal";
import { isCancelled } from "../services/syncService";
import { TabletCloudCupom } from "../types/tabletCloud";

async function main(): Promise<void> {
  const data = process.argv.slice(2).find((a) => a.startsWith("--data="))?.split("=")[1];
  if (!data) throw new Error("Informe --data=YYYY-MM-DD");

  const polgo = new PolgoClient();
  const naPolgo = new Set<string>();
  for (let pagina = 1; ; pagina++) {
    const r = (await polgo.listarDocumentosFiscais(
      {
        anoCampanha: String(config.polgo.campanha.ano),
        identificacaoCampanha: config.polgo.campanha.identificacao,
        dataInicioEmissao: `${data} 00:00:00`,
        dataFimEmissao: `${data} 23:59:59`,
      },
      100,
      pagina
    )) as { retorno?: { cabecalho?: { numeroIdentificacao?: string } }[]; paginas?: number };
    for (const doc of r.retorno ?? []) naPolgo.add(String(doc.cabecalho?.numeroIdentificacao));
    if (pagina >= (r.paginas ?? 1)) break;
  }

  const tabletCloud = new TabletCloudClient();
  const filiais = await tabletCloud.resolveFiliais();
  const cnpjPorFilial = await tabletCloud.getCnpjPorFilial();
  const dia = new Date(`${data}T12:00:00`);

  let lidos = 0;
  let aptos = 0;
  const faltando: { cupom: TabletCloudCupom; numeroDocumento: string }[] = [];
  await tabletCloud.getCuponsInRange(dia, dia, filiais, async (pagina) => {
    for (const cupom of pagina) {
      lidos += 1;
      const cnpj = cnpjPorFilial.get(String(cupom.loja_id));
      if (!cnpj || isCancelled(cupom)) continue;
      try {
        const { numeroDocumento } = mapCupomToDocumentoFiscal(cupom, cnpj);
        aptos += 1;
        if (!naPolgo.has(numeroDocumento)) faltando.push({ cupom, numeroDocumento });
      } catch {
        // Sem CPF ou fora da janela: nao e' apto, entao nao e' esperado na Polgo.
      }
    }
  });

  console.log(`Dia ${data}: lidos ${lidos} | aptos ${aptos} | documentos na Polgo ${naPolgo.size} | aptos fora da Polgo ${faltando.length}`);
  for (const { cupom, numeroDocumento } of faltando) {
    console.log(
      `  venda ${cupom.venda_id} filial ${cupom.loja_id} recebida ${cupom.dtrecebimento} R$ ${cupom.valortotal} doc ${numeroDocumento}`
    );
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Script falhou:", err?.response?.status, err?.response?.data ?? err.message);
    process.exit(1);
  });
