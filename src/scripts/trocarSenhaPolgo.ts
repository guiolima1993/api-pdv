// Quando a Polgo exige troca de senha (403 "A senha deve ser alterada antes de
// continuar"), o login normal passa a devolver um token com escopo "trocarSenha"
// em vez de autenticar. Esse script usa esse token pra chamar o endpoint oficial
// de troca de senha (PATCH /login/v1/logins/trocarSenha) e, se der certo, atualiza
// o POLGO_SENHA no .env automaticamente.
import axios, { AxiosError } from "axios";
import fs from "fs";
import path from "path";
import readline from "readline";
import { config } from "../config";

interface LoginErrorBody {
  status: number;
  mensagem: string;
  retorno: { token: string; escopo: string };
}

function perguntarNovaSenha(): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question("Digite a NOVA senha para o usuario Polgo (" + config.polgo.usuario + "): ", (resposta) => {
      rl.close();
      resolve(resposta.trim());
    });
  });
}

function atualizarEnv(novaSenha: string): void {
  const envPath = path.resolve(__dirname, "../../.env");
  const conteudo = fs.readFileSync(envPath, "utf8");
  const atualizado = conteudo.replace(
    /^POLGO_SENHA=.*$/m,
    `POLGO_SENHA=${novaSenha}`
  );
  fs.writeFileSync(envPath, atualizado);
  console.log("POLGO_SENHA atualizado no .env");
}

async function main(): Promise<void> {
  const http = axios.create({ baseURL: config.polgo.baseUrl, timeout: 30_000 });

  let tokenTrocarSenha: string;
  try {
    await http.post("/login/v1/autenticacao", {
      usuario: config.polgo.usuario,
      senha: config.polgo.senha,
    });
    console.log("Login funcionou normalmente, nenhuma troca de senha necessaria.");
    return;
  } catch (err) {
    const axiosErr = err as AxiosError<LoginErrorBody>;
    const body = axiosErr.response?.data;
    if (axiosErr.response?.status !== 403 || body?.retorno?.escopo !== "trocarSenha") {
      throw err;
    }
    tokenTrocarSenha = body.retorno.token;
  }

  const novaSenha = await perguntarNovaSenha();
  if (!novaSenha) {
    console.error("Nova senha vazia, abortando.");
    process.exit(1);
  }

  await http.patch(
    "/login/v1/logins/trocarSenha",
    { senhaAtual: config.polgo.senha, novaSenha },
    { headers: { Authorization: tokenTrocarSenha } }
  );

  console.log("Senha trocada com sucesso na Polgo.");
  atualizarEnv(novaSenha);
}

main().catch((err) => {
  console.error("Erro:", err?.response?.status, err?.response?.data ?? err.message);
  process.exit(1);
});
