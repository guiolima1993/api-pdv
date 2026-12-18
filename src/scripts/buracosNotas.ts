// Script local de uso manual (somente leitura): procura "buracos" na numeracao das NFC-e
// que a TabletCloud devolve por filial/serie. Um numero que falta entre duas notas
// vizinhas indica uma venda que foi emitida no PDV (o cliente recebeu o cupom) mas NAO
// aparece na API de cupons - logo nunca chega a Polgo. Nao chama a Polgo nem o MySQL.
//
// Uso:
//   npx ts-node --transpile-only src/scripts/buracosNotas.ts --de=YYYY-MM-DD --ate=YYYY-MM-DD [--filial=36110]
import { TabletCloudClient } from "../clients/tabletCloudClient";

interface NotaVista {
  rec: string;
  vendaId: number;
}

const DIA_MS = 24 * 60 * 60 * 1000;

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const arg = (nome: string) => args.find((a) => a.startsWith(`--${nome}=`))?.split("=")[1];
  const de = arg("de");
  const ate = arg("ate");
  if (!de || !ate) throw new Error("Informe --de=YYYY-MM-DD e --ate=YYYY-MM-DD");
  const filialArg = arg("filial");

  const tabletCloud = new TabletCloudClient();
  const filiais = filialArg ? [filialArg] : await tabletCloud.resolveFiliais();

  // filial -> serie -> nnf -> dados da venda
  const notas = new Map<number, Map<number, Map<number, NotaVista>>>();
  let vendas = 0;

  // A API aceita no maximo 10 dias por consulta.
  for (let ini = new Date(`${de}T12:00:00`); ini <= new Date(`${ate}T12:00:00`); ini = new Date(ini.getTime() + 10 * DIA_MS)) {
    const fimJanela = new Date(Math.min(ini.getTime() + 9 * DIA_MS, new Date(`${ate}T12:00:00`).getTime()));
    await tabletCloud.getCuponsInRange(ini, fimJanela, filiais, async (pagina) => {
      for (const cupom of pagina) {
        vendas += 1;
        for (const nota of cupom.notas ?? []) {
          const { nnf, nnf_serie: serie } = nota;
          if (!nnf || !serie) continue;
          const porSerie = notas.get(cupom.loja_id) ?? new Map<number, Map<number, NotaVista>>();
          const porNumero = porSerie.get(serie) ?? new Map<number, NotaVista>();
          porNumero.set(nnf, { rec: cupom.dtrecebimento ?? cupom.dtmovimento, vendaId: cupom.venda_id });
          porSerie.set(serie, porNumero);
          notas.set(cupom.loja_id, porSerie);
        }
      }
    });
  }

  let total = 0;
  for (const [filial, porSerie] of [...notas.entries()].sort((a, b) => a[0] - b[0])) {
    for (const [serie, porNumero] of porSerie) {
      const numeros = [...porNumero.keys()].sort((a, b) => a - b);
      for (let i = 1; i < numeros.length; i++) {
        const faltando = numeros[i] - numeros[i - 1] - 1;
        if (faltando <= 0 || faltando > 20) continue;
        const antes = porNumero.get(numeros[i - 1])!;
        const depois = porNumero.get(numeros[i])!;
        total += faltando;
        const lista = Array.from({ length: faltando }, (_, k) => numeros[i - 1] + 1 + k).join(",");
        console.log(
          `filial ${filial} serie ${serie} nnf faltando ${lista} (entre venda ${antes.vendaId} ${antes.rec} e venda ${depois.vendaId} ${depois.rec})`
        );
      }
    }
  }
  console.log(`\nVendas lidas: ${vendas} | filiais com notas: ${notas.size} | numeros de NFC-e faltando: ${total}`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Script falhou:", err?.response?.status, err?.response?.data ?? err.message);
    process.exit(1);
  });
