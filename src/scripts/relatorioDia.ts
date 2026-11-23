// Script local de uso manual: fecha a conta de um dia. Puxa todos os cupons do dia na
// TabletCloud e mostra quantos sao elegiveis pra Polgo (nao cancelados, com CPF de
// pessoa fisica, dentro da janela). Esse numero e' o que deve bater com a "Lista de
// Vendas" do painel da Polgo pro mesmo dia. Nao chama a Polgo.
//
// Uso:
//   npx ts-node --transpile-only src/scripts/relatorioDia.ts [--data=YYYY-MM-DD] [--listar]
import { TabletCloudClient } from "../clients/tabletCloudClient";
import {
  ForaDoPrazoDaCampanhaError,
  mapCupomToDocumentoFiscal,
  UnidentifiedConsumerError,
} from "../mappers/cupomToDocumentoFiscal";
import { TabletCloudCupom } from "../types/tabletCloud";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dataArg = args.find((a) => a.startsWith("--data="))?.split("=")[1];
  const listar = args.includes("--listar");
  const dia = dataArg ? new Date(`${dataArg}T12:00:00`) : new Date();

  const tabletCloud = new TabletCloudClient();
  const filiais = await tabletCloud.resolveFiliais();
  const cnpjPorFilial = await tabletCloud.getCnpjPorFilial();

  const c = { total: 0, cancelados: 0, semCpf: 0, foraJanela: 0, filialSemCnpj: 0, aptos: 0, valorAptos: 0 };
  const aptos: TabletCloudCupom[] = [];

  await tabletCloud.getCuponsInRange(dia, dia, filiais, async (pagina) => {
    for (const cupom of pagina) {
      c.total += 1;
      if (cupom.isestornado) {
        c.cancelados += 1;
        continue;
      }
      const cnpj = cnpjPorFilial.get(String(cupom.loja_id));
      if (!cnpj) {
        c.filialSemCnpj += 1;
        continue;
      }
      try {
        mapCupomToDocumentoFiscal(cupom, cnpj);
        c.aptos += 1;
        c.valorAptos += cupom.valortotal;
        aptos.push(cupom);
      } catch (err) {
        if (err instanceof UnidentifiedConsumerError) c.semCpf += 1;
        else if (err instanceof ForaDoPrazoDaCampanhaError) c.foraJanela += 1;
        else throw err;
      }
    }
  });

  const label = dia.toISOString().slice(0, 10);
  console.log(`\nResumo TabletCloud - ${label}`);
  console.log(`  Cupons no dia ............ ${c.total}`);
  console.log(`  Estornados ............... ${c.cancelados}`);
  console.log(`  Filial sem CNPJ .......... ${c.filialSemCnpj}`);
  console.log(`  Sem CPF (nao identificado) ${c.semCpf}`);
  console.log(`  Fora da janela local ..... ${c.foraJanela}`);
  console.log(`  APTOS PRA POLGO .......... ${c.aptos}  (R$ ${c.valorAptos.toFixed(2)})`);
  console.log(`\n"Aptos" e' o numero que deve bater com a Lista de Vendas da Polgo nesse dia.`);

  if (listar) {
    console.log("");
    for (const cupom of aptos.sort((a, b) => a.venda_id - b.venda_id)) {
      const cpf = cupom.clientes?.find((cl) => !cl.cancelado && (cl.cpf_cnpj ?? "").replace(/\D/g, "").length === 11)
        ?.cpf_cnpj?.replace(/\D/g, "");
      const chave = cupom.notas?.find((n) => n.chave_acesso)?.chave_acesso ?? `${cupom.loja_id}-${cupom.venda_id}`;
      console.log(`  venda ${cupom.venda_id} filial ${cupom.loja_id} cpf ${cpf} R$ ${cupom.valortotal} doc ${chave}`);
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Script falhou:", err?.response?.status, err?.response?.data ?? err.message);
    process.exit(1);
  });
