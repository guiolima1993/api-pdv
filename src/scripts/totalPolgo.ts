// Total geral de documentos fiscais ja persistidos na Polgo pra campanha, sem filtro de data.
import { PolgoClient } from "../clients/polgoClient";
import { config } from "../config";

async function main(): Promise<void> {
  const polgo = new PolgoClient();
  const retorno: any = await polgo.listarDocumentosFiscais({
    anoCampanha: String(config.polgo.campanha.ano),
    identificacaoCampanha: config.polgo.campanha.identificacao,
  });
  console.log(
    `Total geral de documentos na Polgo (campanha ${config.polgo.campanha.identificacao}): ${retorno.total}`
  );
}

main().catch((err) => {
  console.error("Erro:", err?.response?.status, err?.response?.data ?? err.message);
  process.exit(1);
});
