// Script local de uso manual: cruza o CSV "Consumidores sem numero" exportado do painel
// da Polgo (consumidores cadastrados que nao receberam numero da sorte) com os cupons
// do dia na TabletCloud, pra explicar caso a caso por que a venda nao chegou na Polgo.
// Por padrao e' dry run (so relata). Com --enviar, envia a Polgo os cupons aptos
// (com CPF, nao cancelados, dentro da janela); "ja inserido" e' tratado como ok.
//
// Uso:
//   npx ts-node --transpile-only src/scripts/verificarConsumidoresSemNumero.ts <arquivo.csv> [--data=YYYY-MM-DD] [--enviar]
import fs from "fs";
import { TabletCloudClient } from "../clients/tabletCloudClient";
import { PolgoClient } from "../clients/polgoClient";
import {
  ForaDoPrazoDaCampanhaError,
  mapCupomToDocumentoFiscal,
  UnidentifiedConsumerError,
} from "../mappers/cupomToDocumentoFiscal";
import { describeHttpError } from "../utils/errorUtils";
import { TabletCloudCupom } from "../types/tabletCloud";

interface Consumidor {
  cpf: string;
  nome: string;
  cadastro: string;
}

function lerCsv(caminho: string): Consumidor[] {
  const linhas = fs.readFileSync(caminho, "utf8").split(/\r?\n/).filter(Boolean);
  const header = linhas[0].split(";").map((h) => h.trim().toLowerCase());
  const idxCpf = header.indexOf("cpf");
  const idxNome = header.indexOf("nome");
  const idxCadastro = header.indexOf("datahoracadastro");
  return linhas.slice(1).map((l) => {
    const cols = l.split(";");
    return {
      cpf: (cols[idxCpf] ?? "").replace(/\D/g, "").padStart(11, "0"),
      nome: cols[idxNome] ?? "",
      cadastro: cols[idxCadastro] ?? "",
    };
  });
}

function cpfsDoCupom(cupom: TabletCloudCupom): string[] {
  return (cupom.clientes ?? [])
    .map((c) => (c.cpf_cnpj ?? "").replace(/\D/g, ""))
    .filter((d) => d.length === 11);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const csvPath = args.find((a) => !a.startsWith("--"));
  const dataArg = args.find((a) => a.startsWith("--data="))?.split("=")[1];
  const enviar = args.includes("--enviar");
  if (!csvPath) {
    console.error("Informe o caminho do CSV exportado da Polgo.");
    process.exit(1);
  }

  const dia = dataArg ? new Date(`${dataArg}T12:00:00`) : new Date();
  const consumidores = lerCsv(csvPath);
  const alvo = new Set(consumidores.map((c) => c.cpf));

  const tabletCloud = new TabletCloudClient();
  const filiais = await tabletCloud.resolveFiliais();
  const cnpjPorFilial = await tabletCloud.getCnpjPorFilial();

  // CPF -> cupons do dia em que ele aparece (qualquer estado)
  const porCpf = new Map<string, TabletCloudCupom[]>();
  let totalCupons = 0;
  let comCpf = 0;
  await tabletCloud.getCuponsInRange(dia, dia, filiais, async (pagina) => {
    for (const cupom of pagina) {
      totalCupons += 1;
      const cpfs = cpfsDoCupom(cupom);
      if (cpfs.length) comCpf += 1;
      for (const cpf of cpfs) {
        if (!alvo.has(cpf)) continue;
        const lista = porCpf.get(cpf) ?? [];
        lista.push(cupom);
        porCpf.set(cpf, lista);
      }
    }
  });

  console.log(`\nCupons do dia na TabletCloud: ${totalCupons} (com CPF de pessoa fisica: ${comCpf})\n`);

  const polgo = enviar ? new PolgoClient() : null;
  let semVenda = 0;
  let aptos = 0;
  let enviados = 0;

  for (const c of consumidores) {
    const cupons = porCpf.get(c.cpf) ?? [];
    const cadastroHora = c.cadastro.match(/\d{2}:\d{2}:\d{2}/)?.[0] ?? c.cadastro;
    if (cupons.length === 0) {
      semVenda += 1;
      console.log(`[SEM VENDA NA TABLETCLOUD] ${c.cpf} ${c.nome} (cadastro ${cadastroHora} UTC)`);
      continue;
    }
    for (const cupom of cupons) {
      const cancelado = Boolean(cupom.iscancelado || cupom.isestornado);
      const cnpj = cnpjPorFilial.get(String(cupom.loja_id));
      const base = `${c.cpf} ${c.nome} -> venda ${cupom.venda_id} filial ${cupom.loja_id} dtmov ${cupom.dtmovimento} R$ ${cupom.valortotal}`;
      if (cancelado) {
        console.log(`[CANCELADA/ESTORNADA] ${base}`);
        continue;
      }
      if (!cnpj) {
        console.log(`[FILIAL SEM CNPJ] ${base}`);
        continue;
      }
      try {
        const payload = mapCupomToDocumentoFiscal(cupom, cnpj);
        aptos += 1;
        if (!polgo) {
          console.log(`[APTA - NAO ENVIADA (dry run)] ${base} numeroDocumento=${payload.numeroDocumento}`);
          continue;
        }
        try {
          const retorno = await polgo.inserirDocumentoFiscal(payload);
          enviados += 1;
          console.log(`[ENVIADA] ${base} polgoId=${retorno.id}`);
        } catch (err) {
          const http = describeHttpError(err);
          const msg = ((http.data as { mensagem?: string } | undefined)?.mensagem ?? "").toLowerCase();
          if (msg.includes("inserido")) {
            console.log(`[JA EXISTIA NA POLGO] ${base}`);
          } else {
            console.log(`[ERRO POLGO] ${base} -> ${http.status} ${JSON.stringify(http.data ?? http.message)}`);
          }
        }
      } catch (err) {
        if (err instanceof UnidentifiedConsumerError) {
          console.log(`[CPF NAO CONSIDERADO PELO MAPPER] ${base}`);
        } else if (err instanceof ForaDoPrazoDaCampanhaError) {
          console.log(`[FORA DA JANELA LOCAL] ${base}`);
        } else {
          console.log(`[ERRO] ${base} -> ${(err as Error).message}`);
        }
      }
    }
  }

  console.log(
    `\nResumo: ${consumidores.length} consumidores | sem venda hoje: ${semVenda} | aptas: ${aptos} | enviadas agora: ${enviados}`
  );
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Script falhou:", describeHttpError(err));
    process.exit(1);
  });
