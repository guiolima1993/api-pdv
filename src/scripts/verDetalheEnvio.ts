// Script local de uso manual (NAO roda em producao/cron): mostra em detalhe como uma
// venda seria enviada a Polgo, incluindo descontos dos itens e o valor total da nota.
// Por padrao e' "dry run" (nao chama a API da Polgo, so monta e imprime o payload local).
// Use --enviar para de fato enviar o documento ao ambiente configurado em POLGO_BASE_URL
// (aponte o .env para o ambiente de homologacao antes de usar essa flag).
//
// Uso:
//   npx ts-node-dev --transpile-only --exit src/scripts/verDetalheEnvio.ts [venda_id] [--data=YYYY-MM-DD] [--enviar]
//
// Exemplos:
//   npx ts-node-dev --transpile-only --exit src/scripts/verDetalheEnvio.ts
//   npx ts-node-dev --transpile-only --exit src/scripts/verDetalheEnvio.ts 123456
//   npx ts-node-dev --transpile-only --exit src/scripts/verDetalheEnvio.ts 123456 --data=2026-10-20
import { logger } from "../logger";
import { TabletCloudClient } from "../clients/tabletCloudClient";
import { PolgoClient } from "../clients/polgoClient";
import {
  ForaDoPrazoDaCampanhaError,
  mapCupomToDocumentoFiscal,
  UnidentifiedConsumerError,
} from "../mappers/cupomToDocumentoFiscal";
import { describeHttpError } from "../utils/errorUtils";
import { TabletCloudCupom } from "../types/tabletCloud";

function calcularValorDesconto(cupom: TabletCloudCupom): number {
  return (cupom.itens ?? [])
    .filter((item) => !item.iscancelado)
    .reduce((total, item) => total + (item.valordesconto ?? 0), 0);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const vendaIdArg = args.find((a) => !a.startsWith("--"));
  const vendaIdAlvo = vendaIdArg ? Number(vendaIdArg) : undefined;
  const dataArg = args.find((a) => a.startsWith("--data="))?.split("=")[1];
  const enviar = args.includes("--enviar");

  const dia = dataArg ? new Date(`${dataArg}T00:00:00`) : new Date();

  const tabletCloud = new TabletCloudClient();
  const filiais = await tabletCloud.resolveFiliais();
  const cnpjPorFilial = await tabletCloud.getCnpjPorFilial();

  let alvo: TabletCloudCupom | undefined;
  await tabletCloud.getCuponsInRange(dia, dia, filiais, async (pagina) => {
    if (alvo) return;
    for (const cupom of pagina) {
      if (vendaIdAlvo !== undefined) {
        if (cupom.venda_id === vendaIdAlvo) {
          alvo = cupom;
          return;
        }
        continue;
      }
      // Sem venda_id informado: pega o primeiro cupom do dia que de fato consiga ser mapeado.
      if (!cupom.iscancelado && !cupom.isestornado) {
        alvo = cupom;
        return;
      }
    }
  });

  if (!alvo) {
    logger.error(
      { vendaIdAlvo, data: dia.toISOString().slice(0, 10) },
      "Nenhum cupom encontrado para essa venda/data"
    );
    process.exit(1);
    return;
  }

  const cnpjEmitente = cnpjPorFilial.get(String(alvo.loja_id));
  if (!cnpjEmitente) {
    logger.error({ vendaId: alvo.venda_id, lojaId: alvo.loja_id }, "Filial sem CNPJ cadastrado na TabletCloud");
    process.exit(1);
    return;
  }

  try {
    const payload = mapCupomToDocumentoFiscal(alvo, cnpjEmitente);
    const valorDesconto = calcularValorDesconto(alvo);

    logger.info(
      {
        vendaId: alvo.venda_id,
        lojaId: alvo.loja_id,
        numeroDocumento: payload.numeroDocumento,
        valorTotal: payload.valorTotal,
        valorDesconto,
        formaPagamento: payload.formaPagamento,
        itens: payload.produtosServicos,
        payloadCompleto: payload,
      },
      `Payload que seria enviado a Polgo (venda ${alvo.venda_id}, filial ${alvo.loja_id}, valorTotal ${payload.valorTotal}, valorDesconto ${valorDesconto})`
    );

    if (enviar) {
      const polgo = new PolgoClient();
      const retorno = await polgo.inserirDocumentoFiscal(payload);
      logger.info({ vendaId: alvo.venda_id, polgoId: retorno.id }, "Documento enviado de fato (--enviar)");
    }
  } catch (err) {
    if (err instanceof UnidentifiedConsumerError || err instanceof ForaDoPrazoDaCampanhaError) {
      logger.error({ vendaId: alvo.venda_id, motivo: err.message }, "Essa venda nao seria enviada a Polgo");
      process.exit(1);
      return;
    }
    logger.error({ err: describeHttpError(err) }, "Falha ao montar/enviar o documento");
    process.exit(1);
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    logger.error({ err }, "Script falhou");
    process.exit(1);
  });
