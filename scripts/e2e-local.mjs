// Demonstração reproduzível da jornada no modo local (sem serviços pagos).
// Uso: npm run build && npm start (porta 3100) e, em outro terminal: node scripts/e2e-local.mjs
import { chromium } from "playwright-core";
import { mkdirSync, writeFileSync } from "node:fs";

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const CHROME = process.env.CHROME_PATH ?? "/usr/bin/google-chrome";
mkdirSync("e2e-shots", { recursive: true });
const log = (...a) => console.log("•", ...a);
const fail = (m) => { console.error("✗", m); process.exitCode = 1; };

const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
const ctxA = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: "pt-BR" });
const page = await ctxA.newPage();
const shot = (n) => page.screenshot({ path: `e2e-shots/${n}.png`, fullPage: true });

// 1. Login conta A
await page.goto(`${BASE}/login`);
await page.getByRole("button", { name: /Conta Demo A/ }).click();
await page.waitForURL(`${BASE}/`);
await page.getByRole("heading", { name: "Painel" }).waitFor();
await shot("01-painel");
log("login A + painel");

// 2. Leads: filtro e ordenação no servidor
await page.goto(`${BASE}/leads?band=quente`);
const rows = await page.locator("tbody tr").count();
log(`leads quentes: ${rows}`);
await shot("02-leads-quentes");

// 3. Ficha + geração
await page.goto(`${BASE}/leads?q=Brasa`);
await page.locator("tbody tr a").first().click();
await page.waitForURL(/\/leads\/[0-9a-f-]{36}$/);
const leadUrl = page.url();
await page.getByRole("button", { name: "Gerar" }).click();
await page.getByText("Evidências usadas").waitFor({ timeout: 15000 });
const draft = await page.locator("#draft").inputValue();
if (draft.length < 40 || draft.length > 400) fail(`rascunho WhatsApp com ${draft.length} caracteres`);
if (!(await page.getByText("Resposta simulada").isVisible())) fail("resposta simulada não sinalizada");
await shot("03-ficha-gerada");
log(`rascunho (${draft.length} car.)`);

// 4. Abrir WhatsApp não registra envio
const [popup] = await Promise.all([page.waitForEvent("popup"), page.getByRole("button", { name: "WhatsApp", exact: true }).click()]);
await popup.waitForURL(/wa\.me|whatsapp/, { timeout: 15000 }).catch(() => undefined);
log(`popup: ${popup.url().slice(0, 60)}…`);
await popup.close();
await page.reload();
if (await page.locator("li", { hasText: "Envio confirmado" }).count()) fail("abrir canal registrou envio");
if (!(await page.getByText("Canal aberto").first().isVisible())) fail("canal aberto não registrado");

// 5. Confirmar envio salva a versão exata
await page.getByRole("button", { name: "Confirmar envio" }).click();
await page.getByRole("button", { name: "Confirmar que enviei" }).click();
await page.getByText("Avançar este lead para “Contatado”?").waitFor();
await page.getByRole("button", { name: "Avançar", exact: true }).click();
await page.waitForTimeout(800);
await page.reload();
const hist = await page.locator("li", { hasText: "Envio confirmado" }).first().innerText();
if (!hist.includes(draft.slice(0, 30))) fail("histórico não guardou o texto enviado");
if ((await page.locator("#stage-select").inputValue()) !== "contatado") fail("etapa não avançou após confirmação");
await shot("04-ficha-enviada");
log("envio confirmado + etapa Contatado");

// 6. Follow-up
await page.locator("#fu").fill("2030-01-15T10:30");
await page.locator("form", { has: page.locator("#fu") }).getByRole("button", { name: "Salvar" }).click();
await page.waitForTimeout(800);
log("follow-up agendado");

// 7. Pipeline (mudança de etapa por teclado/toque via select)
await page.goto(`${BASE}/pipeline`);
await page.getByRole("heading", { name: "Pipeline" }).waitFor();
const sel = page.locator("select[class*='h-7']").first();
await sel.selectOption("respondeu");
await page.waitForTimeout(1200);
await shot("05-pipeline");
log("pipeline");

// 8. Descoberta (provedor simulado) com estimativa e job
await page.goto(`${BASE}/descoberta`);
await page.getByRole("button", { name: "Revisar e estimar custo" }).click();
await page.getByText("Custo estimado").waitFor();
await shot("06-descoberta-estimativa");
await page.getByRole("button", { name: "Iniciar descoberta" }).click();
await page.waitForURL(/\/jobs\//);
await page.getByText(/Concluído/).first().waitFor({ timeout: 60000 });
await shot("07-job-concluido");
log("job de descoberta concluído");

// 9. Importação CSV com duplicata
await page.goto(`${BASE}/importar`);
const csv = "Nome;Endereço;Cidade;UF;Telefone;Site;Nota;Avaliações\nBrasa Smash Burger;Rua Fictícia dos Pinheiros, 120;São Paulo;SP;(11) 98888-1001;;4,7;312\nNova Hamburgueria Teste;Rua Nova, 1;Santos;SP;(13) 99999-0001;sem site;4,4;120\n;sem nome;;;;;;\n";
writeFileSync("e2e-shots/teste.csv", csv);
await page.locator("#csv").setInputFiles("e2e-shots/teste.csv");
await page.getByRole("heading", { name: "Mapeamento de colunas" }).waitFor();
await page.getByRole("button", { name: "Validar e revisar duplicatas" }).click();
await page.waitForURL(/\/importar\/[0-9a-f-]{36}/);
await page.getByRole("heading", { name: "Possíveis duplicatas" }).waitFor();
await shot("08-import-revisao");
await page.getByRole("button", { name: "Ignorar" }).first().click();
await page.waitForTimeout(800);
await page.getByRole("button", { name: "Importar", exact: true }).click();
await page.getByText(/Importação concluída:/).waitFor();
log("importação concluída");

// 10. Exportação respeita filtro
const res = await page.request.get(`${BASE}/api/export?band=quente&format=csv`);
const body = await res.text();
const lines = body.trim().split(/\r\n/).length - 1;
log(`export CSV quente: ${lines} linhas, status ${res.status()}`);

// 11. Celular
const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, storageState: await ctxA.storageState() });
const mp = await mobile.newPage();
await mp.goto(leadUrl);
await mp.screenshot({ path: "e2e-shots/09-ficha-celular.png", fullPage: false });
await mobile.close();

// 12. Tema escuro
await page.emulateMedia({ colorScheme: "dark" });
await page.goto(`${BASE}/`);
await page.evaluate(() => localStorage.setItem("theme", "dark"));
await page.reload();
await shot("10-painel-escuro");

// 13. Isolamento: conta B não abre lead de A
const ctxB = await browser.newContext();
const pb = await ctxB.newPage();
await pb.goto(`${BASE}/login`);
await pb.getByRole("button", { name: /Conta Demo B/ }).click();
await pb.waitForURL(`${BASE}/`);
const r = await pb.goto(leadUrl);
const txt = await pb.locator("body").innerText();
if (r.status() !== 404 && !txt.includes("Não encontrado")) fail("conta B acessou lead de A");
const exB = await pb.request.get(`${BASE}/api/export?format=csv`);
if ((await exB.text()).includes("Brasa")) fail("export de B contém dados de A");
log(`isolamento: B recebeu ${r.status()} na ficha de A; export de B sem dados de A`);

await browser.close();
console.log(process.exitCode ? "FALHOU" : "OK: jornada local completa");
