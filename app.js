/* BAHH ERP — módulo Finanças Pessoais
 * Front-end estático. Login Google (escopo drive.file), planilha "BAHH ERP — Meus dados" no Drive do usuário.
 * A planilha é a fonte de verdade: o app lê e grava nas abas Orçamento e Lançamentos.
 * Jairo da Silva · jairo@bahh.in
 */
'use strict';

const CONFIG = {
  clientId: '783098906448-ktt2ln8h4g5dbcr0iflaaluj7bn1di1o.apps.googleusercontent.com',
  escopos: 'https://www.googleapis.com/auth/drive.file openid email profile',
  nomeArquivo: 'BAHH ERP — Meus dados',
  intervaloSync: 20000,
  linhaInicial: 5,
  ultimaLinha: 2000,
  versao: '1.0.0'
};
const GRUPOS = ['Receita', 'Necessidades', 'Estilo de vida', 'Reserva e futuro'];
const SAIDAS = GRUPOS.slice(1);
const CORES = { 'Necessidades': '#8ff0db', 'Estilo de vida': '#b3a6ff', 'Reserva e futuro': '#7fb4ff' };
const ABA_L = 'Lançamentos', ABA_O = 'Orçamento';

const $ = id => document.getElementById(id);
const moeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const br = c => moeda.format(c / 100);
const pct = (v, casas = 1) => new Intl.NumberFormat('pt-BR', { maximumFractionDigits: casas, minimumFractionDigits: casas }).format(v) + '%';
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dataBR = iso => iso.split('-').reverse().join('/');
const serialParaISO = n => new Date(Math.round((n - 25569) * 86400000)).toISOString().slice(0, 10);
const isoParaSerial = iso => (Date.parse(iso + 'T00:00:00Z') / 86400000) + 25569;
const nomeMes = (p, curto) => new Intl.DateTimeFormat('pt-BR', { month: curto ? 'short' : 'long', year: curto ? '2-digit' : 'numeric', timeZone: 'UTC' }).format(new Date(p + '-01T00:00:00Z'));
const tagClasse = g => 't-' + g.split(' ')[0];

const estado = {
  demo: false, token: null, expira: 0, usuario: null, planilhaId: null, linkPlanilha: '#',
  registros: [], ignoradas: [], pesos: [5000, 3000, 2000], mesPlanilha: null, mes: null,
  modificado: null, vista: 'inicio', filtroTipo: 'todos', busca: '', editando: null, grupoForm: 'Receita',
  confirmarData: '', ocupado: false, timer: null, ultimaSync: 0
};

/* ---------------- autenticação ---------------- */
let clienteToken = null, resolverToken = null, rejeitarToken = null;
function iniciarClienteToken() {
  if (clienteToken || !window.google?.accounts?.oauth2) return !!clienteToken;
  clienteToken = google.accounts.oauth2.initTokenClient({
    client_id: CONFIG.clientId, scope: CONFIG.escopos,
    callback: r => {
      if (r.error) { rejeitarToken?.(new Error(r.error_description || r.error)); return; }
      estado.token = r.access_token; estado.expira = Date.now() + (r.expires_in - 120) * 1000;
      resolverToken?.(r.access_token);
    },
    error_callback: e => rejeitarToken?.(new Error(e?.type === 'popup_closed' ? 'Login cancelado.' : 'Não foi possível abrir o login do Google. Permita pop-ups para este site.'))
  });
  return true;
}
function pedirToken(silencioso) {
  return new Promise((ok, falha) => {
    if (!iniciarClienteToken()) return falha(new Error('O Google ainda está carregando. Tente de novo em instantes.'));
    resolverToken = ok; rejeitarToken = falha;
    clienteToken.requestAccessToken({ prompt: silencioso ? '' : 'select_account', hint: estado.usuario?.email });
  });
}
async function token() {
  if (estado.token && Date.now() < estado.expira) return estado.token;
  return pedirToken(true);
}
async function api(url, opcoes = {}, tentativa = 0) {
  const t = await token();
  const r = await fetch(url, { ...opcoes, headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json', ...(opcoes.headers || {}) } });
  if (r.status === 401 && tentativa === 0) { estado.token = null; return api(url, opcoes, 1); }
  if (r.status === 429 && tentativa < 3) { await new Promise(s => setTimeout(s, 1500 * (tentativa + 1))); return api(url, opcoes, tentativa + 1); }
  if (!r.ok) {
    let msg = 'Erro ' + r.status;
    try { msg = (await r.json()).error?.message || msg; } catch (_) {}
    throw new Error(msg);
  }
  return r.status === 204 ? null : r.json();
}
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets/';
const DRIVE = 'https://www.googleapis.com/drive/v3/files';
const faixa = a => encodeURIComponent(a);

/* ---------------- planilha ---------------- */
async function localizarOuCriarPlanilha() {
  const chave = 'bahh.planilha.' + estado.usuario.email;
  let id = null;
  try { id = localStorage.getItem(chave); } catch (_) {}
  if (id) {
    try {
      const f = await api(`${DRIVE}/${id}?fields=id,trashed,webViewLink,modifiedTime`);
      if (!f.trashed) return guardar(f);
    } catch (_) {}
  }
  const q = encodeURIComponent(`name='${CONFIG.nomeArquivo}' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false`);
  const lista = await api(`${DRIVE}?q=${q}&fields=files(id,webViewLink,modifiedTime)&orderBy=createdTime`);
  if (lista.files?.length) return guardar(lista.files[0]);
  aviso('Criando a planilha "' + CONFIG.nomeArquivo + '" no seu Google Drive…');
  const nova = await criarPlanilha();
  aviso('');
  return guardar(nova);
  function guardar(f) {
    estado.planilhaId = f.id; estado.linkPlanilha = f.webViewLink || `https://docs.google.com/spreadsheets/d/${f.id}/edit`;
    try { localStorage.setItem(chave, f.id); } catch (_) {}
    return f;
  }
}

async function criarPlanilha() {
  const hoje = new Date();
  const inicioMes = new Date(Date.UTC(hoje.getFullYear(), hoje.getMonth(), 1)).toISOString().slice(0, 10);
  const criada = await api(SHEETS, { method: 'POST', body: JSON.stringify({
    properties: { title: CONFIG.nomeArquivo, locale: 'pt_BR', timeZone: 'America/Sao_Paulo' },
    sheets: [ABA_O, ABA_L, 'Instruções'].map((t, i) => ({ properties: { sheetId: i + 1, title: t, index: i, gridProperties: { rowCount: i === 1 ? CONFIG.ultimaLinha : 60, columnCount: i === 1 ? 6 : 8, frozenRowCount: i === 1 ? 4 : 0 } } }))
  }) });
  const id = criada.spreadsheetId;
  const L = `'${ABA_L}'`, N = CONFIG.ultimaLinha;
  const somase = linha => `=SUMIFS(${L}!D5:D${N},${L}!A5:A${N},">="&DATE(YEAR($B$5),MONTH($B$5),1),${L}!A5:A${N},"<"&DATE(YEAR($B$5),MONTH($B$5)+1,1),${L}!C5:C${N},A${linha})`;
  await api(`${SHEETS}${id}/values:batchUpdate`, { method: 'POST', body: JSON.stringify({ valueInputOption: 'USER_ENTERED', data: [
    { range: `'${ABA_O}'!A1:E11`, values: [
      ['Orçamento pessoal mensal', '', '', '', ''], ['BAHH ERP · Jairo da Silva', '', '', '', ''], ['', '', '', '', ''],
      ['Grupo', 'Peso', 'Planejado', 'Realizado', 'Diferença'],
      ['Mês de referência', `=DATE(${inicioMes.slice(0, 4)},${+inicioMes.slice(5, 7)},1)`, '', '', ''],
      ['Receita', '', '', somase(6), ''],
      ['Necessidades', 0.5, '=$D$6*B7', somase(7), '=C7-D7'],
      ['Estilo de vida', 0.3, '=$D$6*B8', somase(8), '=C8-D8'],
      ['Reserva e futuro', 0.2, '=$D$6*B9', somase(9), '=C9-D9'],
      ['Margem disponível', '', '', '=D6-SUM(D7:D9)', ''],
      ['Distribuição dos pesos', '=IF(ABS(SUM(B7:B9)-1)<0.0001,"100%","Revise os pesos")', '', '', '']
    ] },
    { range: `${L}!A1:D4`, values: [['Lançamentos', '', '', ''], ['Preencha aqui ou pelo BAHH ERP. Linhas a partir da 5.', '', '', ''], ['', '', '', ''], ['Data', 'Descrição', 'Grupo', 'Valor']] },
    { range: `'Instruções'!A1:B8`, values: [
      ['Como usar', ''], ['BAHH ERP · Jairo da Silva · jairo@bahh.in', ''], ['', ''],
      ['1. Lançamentos', 'Preencha Data, Descrição, Grupo (lista) e Valor positivo a partir da linha 5, aqui ou pelo app. Os dois ficam sincronizados.'],
      ['2. Orçamento', 'B5 define o mês de referência. B7:B9 são os pesos dos grupos e precisam somar 100%.'],
      ['3. Cabeçalhos', 'Não altere os títulos da linha 4 da aba Lançamentos: o app usa esses nomes para encontrar os dados.'],
      ['4. Diferença', 'Planejado menos realizado. Na reserva, valor positivo indica quanto falta aportar.'],
      ['5. Privacidade', 'A planilha fica no seu Drive. O BAHH ERP só acessa arquivos que ele mesmo criou.']
    ] }
  ] }) });
  const moedaFmt = { numberFormat: { type: 'CURRENCY', pattern: '"R$" #,##0.00' } };
  const titulo = { textFormat: { bold: true, fontSize: 14 } };
  const cab = { textFormat: { bold: true }, backgroundColor: { red: .87, green: .95, blue: .94 } };
  const rep = (sheetId, r1, r2, c1, c2, fmt, campos) => ({ repeatCell: { range: { sheetId, startRowIndex: r1, endRowIndex: r2, startColumnIndex: c1, endColumnIndex: c2 }, cell: { userEnteredFormat: fmt }, fields: 'userEnteredFormat(' + campos + ')' } });
  await api(`${SHEETS}${id}:batchUpdate`, { method: 'POST', body: JSON.stringify({ requests: [
    rep(1, 0, 1, 0, 1, titulo, 'textFormat'), rep(2, 0, 1, 0, 1, titulo, 'textFormat'), rep(3, 0, 1, 0, 1, titulo, 'textFormat'),
    rep(1, 3, 4, 0, 5, cab, 'textFormat,backgroundColor'), rep(2, 3, 4, 0, 4, cab, 'textFormat,backgroundColor'), rep(3, 3, 4, 0, 2, cab, 'textFormat,backgroundColor'),
    rep(1, 4, 5, 1, 2, { numberFormat: { type: 'DATE', pattern: 'dd/mm/yyyy' } }, 'numberFormat'),
    rep(1, 6, 9, 1, 2, { numberFormat: { type: 'PERCENT', pattern: '0%' } }, 'numberFormat'),
    rep(1, 5, 10, 2, 5, moedaFmt, 'numberFormat'),
    rep(2, 4, N, 0, 1, { numberFormat: { type: 'DATE', pattern: 'dd/mm/yyyy' } }, 'numberFormat'),
    rep(2, 4, N, 3, 4, moedaFmt, 'numberFormat'),
    { setDataValidation: { range: { sheetId: 2, startRowIndex: 4, endRowIndex: N, startColumnIndex: 2, endColumnIndex: 3 }, rule: { condition: { type: 'ONE_OF_LIST', values: GRUPOS.map(g => ({ userEnteredValue: g })) }, strict: true, showCustomUi: true } } },
    { setDataValidation: { range: { sheetId: 2, startRowIndex: 4, endRowIndex: N, startColumnIndex: 0, endColumnIndex: 1 }, rule: { condition: { type: 'DATE_IS_VALID' }, strict: true, inputMessage: 'Data no formato dd/mm/aaaa' } } },
    { setDataValidation: { range: { sheetId: 2, startRowIndex: 4, endRowIndex: N, startColumnIndex: 3, endColumnIndex: 4 }, rule: { condition: { type: 'NUMBER_GREATER', values: [{ userEnteredValue: '0' }] }, strict: true, inputMessage: 'Valor maior que zero' } } },
    { updateDimensionProperties: { range: { sheetId: 2, dimension: 'COLUMNS', startIndex: 1, endIndex: 2 }, properties: { pixelSize: 280 }, fields: 'pixelSize' } },
    { updateDimensionProperties: { range: { sheetId: 2, dimension: 'COLUMNS', startIndex: 2, endIndex: 3 }, properties: { pixelSize: 150 }, fields: 'pixelSize' } },
    { updateDimensionProperties: { range: { sheetId: 1, dimension: 'COLUMNS', startIndex: 0, endIndex: 1 }, properties: { pixelSize: 190 }, fields: 'pixelSize' } },
    { updateDimensionProperties: { range: { sheetId: 3, dimension: 'COLUMNS', startIndex: 1, endIndex: 2 }, properties: { pixelSize: 620 }, fields: 'pixelSize' } },
    { protectRange: { protectedRange: { range: { sheetId: 2, startRowIndex: 3, endRowIndex: 4 }, description: 'Cabeçalhos usados pelo BAHH ERP', warningOnly: true } } }
  ] }) });
  return api(`${DRIVE}/${id}?fields=id,webViewLink,modifiedTime`);
}

async function carregar() {
  const r = await api(`${SHEETS}${estado.planilhaId}/values:batchGet?ranges=${faixa(`'${ABA_L}'!A4:D${CONFIG.ultimaLinha}`)}&ranges=${faixa(`'${ABA_O}'!B5`)}&ranges=${faixa(`'${ABA_O}'!A7:B9`)}&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`);
  const [lanc, mes, pesos] = r.valueRanges.map(v => v.values || []);
  const cab = (lanc[0] || []).map(String);
  if (['Data', 'Descrição', 'Grupo', 'Valor'].some((h, i) => cab[i] !== h)) throw new Error('Os cabeçalhos da linha 4 da aba Lançamentos foram alterados. Restaure "Data, Descrição, Grupo, Valor".');
  interpretar(lanc.slice(1));
  const m = mes[0]?.[0];
  estado.mesPlanilha = typeof m === 'number' ? serialParaISO(m).slice(0, 7) : null;
  const p = pesos.map(l => l[1]);
  if (p.length === 3 && p.every(v => typeof v === 'number' && v >= 0 && v <= 1)) estado.pesos = p.map(v => Math.round(v * 10000));
  if (!estado.mes) estado.mes = estado.mesPlanilha || new Date().toISOString().slice(0, 7);
}

function interpretar(linhas) {
  const registros = [], ignoradas = [];
  linhas.forEach((l, i) => {
    const [data, desc, grupo, valor] = [l[0] ?? '', l[1] ?? '', l[2] ?? '', l[3] ?? ''];
    if ([data, desc, grupo, valor].every(v => v === '')) return;
    const linha = CONFIG.linhaInicial + i;
    let motivo = '';
    if (typeof data !== 'number') motivo = 'data não reconhecida';
    else if (typeof desc !== 'string' && typeof desc !== 'number' || String(desc).trim() === '') motivo = 'sem descrição';
    else if (!GRUPOS.includes(grupo)) motivo = 'grupo fora da lista';
    else if (typeof valor !== 'number' || !(valor > 0)) motivo = 'valor inválido';
    if (motivo) { ignoradas.push({ linha, motivo }); return; }
    registros.push({ linha, data: serialParaISO(data), descricao: String(desc), grupo, centavos: Math.round(valor * 100) });
  });
  estado.registros = registros; estado.ignoradas = ignoradas;
}

/* gravação com conferência: a linha precisa estar como o app a conhece */
async function conferirLinha(reg) {
  const r = await api(`${SHEETS}${estado.planilhaId}/values/${faixa(`'${ABA_L}'!A${reg.linha}:D${reg.linha}`)}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`);
  const l = r.values?.[0] || [];
  const igual = typeof l[0] === 'number' && serialParaISO(l[0]) === reg.data && String(l[1] ?? '') === reg.descricao && l[2] === reg.grupo && Math.round((l[3] || 0) * 100) === reg.centavos;
  if (!igual) throw new Error('Este lançamento foi alterado na planilha. Os dados foram atualizados: confira e tente de novo.');
}
function linhaLivre() {
  const usadas = new Set([...estado.registros.map(r => r.linha), ...estado.ignoradas.map(r => r.linha)]);
  let n = CONFIG.linhaInicial; while (usadas.has(n)) n++;
  if (n > CONFIG.ultimaLinha) throw new Error('A aba Lançamentos chegou ao limite de linhas.');
  return n;
}
const valoresLinha = it => [[isoParaSerial(it.data), it.descricao, it.grupo, it.centavos / 100]];

const backend = {
  async salvar(item, original) {
    if (estado.demo) return demo.salvar(item, original);
    if (original) await conferirLinha(original);
    const linha = original ? original.linha : linhaLivre();
    await api(`${SHEETS}${estado.planilhaId}/values/${faixa(`'${ABA_L}'!A${linha}:D${linha}`)}?valueInputOption=RAW`, { method: 'PUT', body: JSON.stringify({ values: valoresLinha(item) }) });
  },
  async excluir(original) {
    if (estado.demo) return demo.excluir(original);
    await conferirLinha(original);
    await api(`${SHEETS}${estado.planilhaId}/values/${faixa(`'${ABA_L}'!A${original.linha}:D${original.linha}`)}:clear`, { method: 'POST', body: '{}' });
  },
  async pesos(novos) {
    if (estado.demo) { estado.pesos = novos; return; }
    await api(`${SHEETS}${estado.planilhaId}/values/${faixa(`'${ABA_O}'!B7:B9`)}?valueInputOption=RAW`, { method: 'PUT', body: JSON.stringify({ values: novos.map(p => [p / 10000]) }) });
  },
  async mesPlanilha(mes) {
    if (estado.demo) { estado.mesPlanilha = mes; return; }
    await api(`${SHEETS}${estado.planilhaId}/values/${faixa(`'${ABA_O}'!B5`)}?valueInputOption=RAW`, { method: 'PUT', body: JSON.stringify({ values: [[isoParaSerial(mes + '-01')]] }) });
  },
  async recarregar() { if (!estado.demo) await carregar(); }
};

/* ---------------- demonstração (sem login) ---------------- */
const demo = {
  dados: [
    ['2026-07-05', 'Renda do mês', 'Receita', 650000], ['2026-07-07', 'Aluguel e contas', 'Necessidades', 220000],
    ['2026-07-12', 'Alimentação e transporte', 'Necessidades', 110000], ['2026-07-17', 'Lazer e compras', 'Estilo de vida', 130000],
    ['2026-07-20', 'Aporte', 'Reserva e futuro', 100000], ['2026-08-05', 'Renda do mês', 'Receita', 500000]
  ],
  iniciar() {
    estado.registros = this.dados.map((d, i) => ({ linha: 5 + i, data: d[0], descricao: d[1], grupo: d[2], centavos: d[3] }));
    estado.mesPlanilha = '2026-07'; estado.mes = '2026-07';
  },
  salvar(item, original) {
    if (original) Object.assign(estado.registros.find(r => r.linha === original.linha), item);
    else estado.registros.push({ ...item, linha: linhaLivre() });
  },
  excluir(original) { estado.registros = estado.registros.filter(r => r.linha !== original.linha); }
};

/* ---------------- sincronização ---------------- */
function statusSync(tipo, texto) {
  $('sync-ponto').className = 'ponto ' + tipo; $('sync-texto').textContent = texto;
}
async function sincronizar(forcar) {
  if (estado.demo || estado.ocupado || document.hidden || !estado.planilhaId) return;
  try {
    const f = await api(`${DRIVE}/${estado.planilhaId}?fields=modifiedTime,trashed`);
    if (f.trashed) throw new Error('A planilha foi para a lixeira do Drive.');
    if (forcar || f.modifiedTime !== estado.modificado) {
      statusSync('ocupado', 'Sincronizando…');
      await carregar(); estado.modificado = f.modifiedTime; render();
    }
    estado.ultimaSync = Date.now(); statusSync('ok', 'Sincronizado com a planilha');
  } catch (e) { statusSync('erro', 'Sem sincronizar'); console.warn(e); }
}
function agendarSync() {
  clearInterval(estado.timer);
  estado.timer = setInterval(() => sincronizar(false), CONFIG.intervaloSync);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sincronizar(false); });
  window.addEventListener('focus', () => sincronizar(false));
}

/* ---------------- cálculos ---------------- */
function doMes(mes = estado.mes) { return estado.registros.filter(r => r.data.slice(0, 7) === mes); }
function resumo(mes = estado.mes) {
  const lista = doMes(mes);
  const soma = g => lista.filter(r => r.grupo === g).reduce((s, r) => s + r.centavos, 0);
  const receitas = soma('Receita'); const porGrupo = Object.fromEntries(SAIDAS.map(g => [g, soma(g)]));
  const saidas = SAIDAS.reduce((s, g) => s + porGrupo[g], 0);
  const metas = Object.fromEntries(SAIDAS.map((g, i) => [g, Math.round(receitas * estado.pesos[i] / 10000)]));
  return { lista, receitas, saidas, margem: receitas - saidas, porGrupo, metas, qReceitas: lista.filter(r => r.grupo === 'Receita').length };
}

/* ---------------- telas ---------------- */
const TITULOS = { inicio: 'Visão geral', lancamentos: 'Lançamentos', orcamento: 'Orçamento', analise: 'Análise', negocios: 'Negócios', fluxo: 'Fluxo de Caixa', precificacao: 'Precificação', dashboard: 'Dashboard Gerencial' };
const MODULOS = {
  negocios: ['Gestão Financeira de Negócios', 'Caixa da empresa, movimentações por categoria, saldo acumulado e filtros por período.'],
  fluxo: ['Fluxo de Caixa Preditivo', 'Projeção de entradas e saídas, comparação projetado × realizado e horizonte de caixa.'],
  precificacao: ['Precificação e Margem', 'Custos, despesas, impostos, margem sobre o preço e markup sobre o custo.'],
  dashboard: ['Dashboard Gerencial', 'Indicadores consolidados, histórico de 12 meses e gráficos gerenciais.']
};

function render() {
  const v = estado.vista;
  document.querySelectorAll('[data-v]').forEach(a => { if (a.dataset.v === v) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  $('titulo').textContent = TITULOS[v] === 'Visão geral' ? nomeMes(estado.mes).replace(/^./, c => c.toUpperCase()) : TITULOS[v];
  $('trilha').textContent = MODULOS[v] ? 'Módulos' : 'Finanças Pessoais' + (v === 'inicio' ? ' › Visão geral' : ' › ' + TITULOS[v]);
  $('mes').value = estado.mes;
  document.title = TITULOS[v] + ' · BAHH ERP';
  const html = ({ inicio: telaInicio, lancamentos: telaLancamentos, orcamento: telaOrcamento, analise: telaAnalise }[v] || telaModulo)();
  $('vista').innerHTML = html;
  ligarTela();
  aviso(avisosDados());
}

function blocoMetas(r) {
  const escala = Math.max(1, ...SAIDAS.flatMap(g => [r.porGrupo[g], r.metas[g]]));
  return SAIDAS.map((g, i) => {
    const real = r.porGrupo[g], meta = r.metas[g], d = meta - real, reserva = g === 'Reserva e futuro';
    let nota = 'Sem meta: lance a receita do mês';
    if (meta > 0 || real > 0) nota = d === 0 ? 'Dentro da meta' : reserva ? (d > 0 ? `Faltam ${br(d)} para a meta` : `${br(-d)} acima da meta`) : (d > 0 ? `${br(d)} disponíveis` : `${br(-d)} acima do limite`);
    const alerta = !reserva && d < 0;
    return `<div><div class="linha-meta"><span>${g} · ${pct(estado.pesos[i] / 100, 0)}</span><span>${br(real)} <span style="color:var(--suave)">/ ${br(meta)}</span></span></div>
      <div class="barra"><i class="${alerta ? 'acima' : ''}" style="width:${real / escala * 100}%"></i>${meta ? `<b style="left:${meta / escala * 100}%"></b>` : ''}</div>
      <div class="nota ${alerta ? 'alerta' : ''}">${nota}</div></div>`;
  }).join('');
}
function linhasTabela(lista, acoes) {
  return lista.map(r => `<tr tabindex="0" data-linha="${r.linha}"><td>${dataBR(r.data)}</td><td>${esc(r.descricao)}</td><td><span class="tag ${tagClasse(r.grupo)}">${r.grupo}</span></td><td class="num ${r.grupo === 'Receita' ? 'pos' : ''}">${r.grupo === 'Receita' ? '+ ' : ''}${br(r.centavos)}</td>${acoes ? '<td class="num"><a href="#" data-editar>Editar</a></td>' : ''}</tr>`).join('');
}
function avisosDados() {
  const partes = [];
  if (estado.ignoradas.length) partes.push(`${estado.ignoradas.length} linha(s) da planilha não entraram: ` + estado.ignoradas.slice(0, 4).map(x => `linha ${x.linha} (${x.motivo})`).join('; ') + (estado.ignoradas.length > 4 ? '…' : '') + '.');
  if (estado.mesPlanilha && estado.mesPlanilha !== estado.mes && estado.vista === 'orcamento') partes.push(`A aba Orçamento da planilha está em ${nomeMes(estado.mesPlanilha)}.`);
  return partes.join(' ');
}

function telaInicio() {
  const r = resumo();
  const usado = r.receitas ? Math.min(100, r.saidas / r.receitas * 100) : 0;
  const ult = [...r.lista].sort((a, b) => b.data.localeCompare(a.data) || b.linha - a.linha).slice(0, 6);
  const tot = r.saidas || 1;
  let acum = 0;
  const arcos = SAIDAS.map(g => { const p = r.porGrupo[g] / tot * 100; const s = `<circle cx="18" cy="18" r="15.9" fill="none" stroke="${CORES[g]}" stroke-width="4.5" stroke-dasharray="${p} 100" stroke-dashoffset="${-acum}" transform="rotate(-90 18 18)"/>`; acum += p; return s; }).join('');
  return `
  <section class="grade k4">
    <div class="g card span2 destaque">
      <svg class="anel" viewBox="0 0 36 36" role="img" aria-label="${pct(usado)} da receita usada"><circle cx="18" cy="18" r="15.9" fill="none" stroke="rgba(255,255,255,.14)" stroke-width="3.2"/><circle cx="18" cy="18" r="15.9" fill="none" stroke="${usado >= 100 ? '#ffd38f' : '#8ff0db'}" stroke-width="3.2" stroke-linecap="round" stroke-dasharray="${usado} 100" transform="rotate(-90 18 18)"/><text x="18" y="18.5" text-anchor="middle" font-size="7" font-weight="700" fill="#fff" font-family="Inter,sans-serif">${Math.round(usado)}%</text><text x="18" y="24" text-anchor="middle" font-size="3" fill="#b6c4da" font-family="Inter,sans-serif">usado</text></svg>
      <div class="kpi"><small>Margem disponível</small><strong>${br(r.margem)}</strong><span>${r.receitas ? pct(r.margem / r.receitas * 100) + ' da receita do mês ainda livre' : 'Lance a receita do mês para calcular'}</span></div>
    </div>
    <div class="g card kpi"><small>Receitas</small><strong>${br(r.receitas)}</strong><span>${r.qReceitas} lançamento(s)</span></div>
    <div class="g card kpi"><small>Saídas</small><strong>${br(r.saidas)}</strong><span>${r.lista.length - r.qReceitas} lançamento(s)</span></div>
  </section>
  <section class="grade k3">
    <div class="g card span2"><h2>Planejado × Realizado</h2><div class="lista-metas">${blocoMetas(r)}</div></div>
    <div class="g card"><h2>Saídas por grupo</h2>${r.saidas ? `<div class="rosca"><svg width="120" height="120" viewBox="0 0 36 36" role="img" aria-label="Distribuição das saídas">${arcos}</svg><div class="legenda">${SAIDAS.map(g => `<span><i style="background:${CORES[g]}"></i>${g} ${pct(r.porGrupo[g] / tot * 100)}</span>`).join('')}</div></div>` : '<p class="vazio">Sem saídas neste mês.</p>'}</div>
  </section>
  <section class="g card">
    <div class="cab"><h2>Últimos lançamentos</h2><a href="#/lancamentos">Ver todos</a></div>
    ${ult.length ? `<div class="tabela-caixa"><table class="tb-lanc"><thead><tr><th style="width:16%">Data</th><th style="width:40%">Descrição</th><th style="width:24%">Grupo</th><th class="num" style="width:20%">Valor</th></tr></thead><tbody>${linhasTabela(ult)}</tbody></table></div>` : '<p class="vazio">Nenhum lançamento neste mês. Use “+ Novo lançamento” ou preencha a aba Lançamentos da planilha.</p>'}
  </section>`;
}

function telaLancamentos() {
  const r = resumo();
  const b = estado.busca.trim().toLocaleLowerCase('pt-BR');
  const lista = r.lista.filter(x => (estado.filtroTipo === 'todos' || (estado.filtroTipo === 'receitas') === (x.grupo === 'Receita')) && x.descricao.toLocaleLowerCase('pt-BR').includes(b))
    .sort((a, c) => a.data.localeCompare(c.data) || a.linha - c.linha);
  const chip = (k, t) => `<button type="button" class="btn chip" data-tipo="${k}" aria-pressed="${estado.filtroTipo === k}">${t}</button>`;
  return `<section class="g card">
    <div class="filtros"><label>Buscar<input id="busca" type="search" placeholder="Descrição" value="${esc(estado.busca)}"></label><div class="chips">${chip('todos', 'Todos')}${chip('receitas', 'Receitas')}${chip('saidas', 'Saídas')}</div></div>
    ${lista.length ? `<div class="tabela-caixa"><table class="tb-lanc"><thead><tr><th style="width:15%">Data</th><th style="width:35%">Descrição</th><th style="width:22%">Grupo</th><th class="num" style="width:18%">Valor</th><th class="num" style="width:10%">Ações</th></tr></thead>
    <tbody>${linhasTabela(lista, true)}</tbody>
    <tfoot><tr><th scope="row">Saldo do mês</th><td style="color:var(--suave);font-weight:400">${r.lista.length} lançamento(s)</td><td style="color:var(--suave);font-weight:400">Saídas ${br(r.saidas)}</td><td class="num">${br(r.margem)}</td><td></td></tr></tfoot></table></div>`
    : `<p class="vazio">Nenhum lançamento encontrado em ${nomeMes(estado.mes)}.</p>`}
  </section>`;
}

function telaOrcamento() {
  const r = resumo();
  const sinc = estado.mesPlanilha === estado.mes;
  return `<section class="grade k3">
    <div class="g card span2"><div class="cab"><h2>Planejado × Realizado · ${nomeMes(estado.mes)}</h2></div>
      <div class="tabela-caixa"><table><thead><tr><th style="width:34%">Grupo</th><th class="num" style="width:22%">Planejado</th><th class="num" style="width:22%">Realizado</th><th class="num" style="width:22%">Diferença</th></tr></thead><tbody>
      <tr><td>Receita</td><td class="num">—</td><td class="num pos">${br(r.receitas)}</td><td class="num">—</td></tr>
      ${SAIDAS.map(g => `<tr><td>${g}</td><td class="num">${br(r.metas[g])}</td><td class="num">${br(r.porGrupo[g])}</td><td class="num" style="color:${r.metas[g] - r.porGrupo[g] < 0 && g !== 'Reserva e futuro' ? 'var(--ambar)' : 'inherit'}">${br(r.metas[g] - r.porGrupo[g])}</td></tr>`).join('')}
      </tbody><tfoot><tr><th scope="row">Margem disponível</th><td></td><td class="num">${br(r.margem)}</td><td></td></tr></tfoot></table></div></div>
    <div class="g card"><h2>Mês da planilha</h2><p class="info" style="margin-bottom:12px">A aba Orçamento da planilha calcula o mês da célula B5${estado.mesPlanilha ? ` (hoje: ${nomeMes(estado.mesPlanilha)})` : ''}.</p>
      <button type="button" class="btn ${sinc ? 'fantasma' : 'primario'}" id="usar-mes" ${sinc ? 'disabled' : ''}>${sinc ? 'Planilha já está neste mês' : 'Usar ' + nomeMes(estado.mes) + ' na planilha'}</button></div>
  </section>
  <section class="g card"><h2>Distribuição do orçamento</h2>
    <form id="form-pesos" class="pesos">${SAIDAS.map((g, i) => `<label>${g} (%)<input type="number" min="0" max="100" step="0.01" id="peso-${i}" value="${estado.pesos[i] / 100}" class="dir"></label>`).join('')}
    <p id="pesos-total" class="info"></p><p id="pesos-erro" class="erro" role="alert"></p><div><button class="btn primario" id="pesos-salvar">Salvar pesos</button></div></form>
  </section>`;
}

function telaAnalise() {
  const [a, m] = estado.mes.split('-').map(Number);
  const meses = Array.from({ length: 6 }, (_, i) => new Date(Date.UTC(a, m - 6 + i, 1)).toISOString().slice(0, 7));
  const dados = meses.map(p => ({ p, ...resumo(p) }));
  const escala = Math.max(1, ...dados.flatMap(d => [d.receitas, d.saidas]));
  return `<section class="g card"><div class="cab"><h2>Evolução mensal</h2><span class="info">${nomeMes(meses[0], true)} a ${nomeMes(meses[5], true)} · receitas e saídas</span></div>
    <div class="meses">${dados.map(d => `<button type="button" class="mes" data-mes="${d.p}"><strong>${nomeMes(d.p, true)}</strong><span class="colunas" aria-hidden="true"><i style="height:${d.receitas / escala * 100}%"></i><i style="height:${d.saidas / escala * 100}%"></i></span>${d.lista.length ? `<small>Receitas ${br(d.receitas)}</small><small>Saídas ${br(d.saidas)}</small><small style="color:${d.margem < 0 ? 'var(--rosa)' : '#b9f5dc'}">Margem ${br(d.margem)}</small>` : '<small>Sem lançamentos</small>'}</button>`).join('')}</div>
    <div class="legenda" style="flex-direction:row;gap:18px;margin-top:14px"><span><i style="background:var(--turquesa)"></i>Receitas</span><span><i style="background:var(--lilas)"></i>Saídas</span></div></section>`;
}

function telaModulo() {
  const [nome, desc] = MODULOS[estado.vista] || ['Módulo', ''];
  return `<section class="g card" style="max-width:720px"><h2>${nome}</h2><p style="color:var(--suave);margin:0 0 16px">${desc}</p>
    <p class="info">Este módulo está em desenvolvimento e vai seguir o mesmo padrão do Finanças Pessoais: a planilha do curso como fonte de dados, com lançamentos pelo sistema ou direto na planilha.</p>
    <p style="margin-top:16px"><a href="#/inicio">Voltar para Finanças Pessoais</a></p></section>`;
}

function ligarTela() {
  const vista = $('vista');
  vista.querySelectorAll('tbody tr[data-linha]').forEach(tr => {
    const abrirLinha = e => { e?.preventDefault(); abrirForm(estado.registros.find(r => r.linha === +tr.dataset.linha)); };
    tr.addEventListener('click', abrirLinha);
    tr.addEventListener('keydown', e => { if (e.key === 'Enter') abrirLinha(e); });
  });
  vista.querySelectorAll('[data-tipo]').forEach(b => b.onclick = () => { estado.filtroTipo = b.dataset.tipo; render(); });
  const busca = $('busca');
  if (busca) busca.oninput = () => { estado.busca = busca.value; const pos = busca.selectionStart; render(); const nb = $('busca'); nb.focus(); nb.setSelectionRange(pos, pos); };
  vista.querySelectorAll('[data-mes]').forEach(b => b.onclick = () => { estado.mes = b.dataset.mes; location.hash = '#/lancamentos'; });
  const usar = $('usar-mes');
  if (usar) usar.onclick = () => executar(usar, async () => { await backend.mesPlanilha(estado.mes); estado.mesPlanilha = estado.mes; }, 'Planilha ajustada para ' + nomeMes(estado.mes) + '.');
  const fp = $('form-pesos');
  if (fp) {
    const ler = () => [0, 1, 2].map(i => Math.round(parseFloat($('peso-' + i).value.replace(',', '.')) * 100));
    const total = () => { const t = ler().reduce((s, v) => s + v, 0); $('pesos-total').textContent = Number.isFinite(t) ? 'Total: ' + pct(t / 100, 2) : 'Preencha os três pesos.'; return t; };
    total(); fp.oninput = total;
    fp.onsubmit = e => { e.preventDefault(); $('pesos-erro').textContent = ''; if (total() !== 10000) { $('pesos-erro').textContent = 'Os pesos precisam somar 100%.'; return; }
      const novos = ler(); executar($('pesos-salvar'), async () => { await backend.pesos(novos); estado.pesos = novos; }, 'Pesos atualizados.', $('pesos-erro')); };
  }
}

/* ---------------- formulário ---------------- */
function abrirForm(reg) {
  estado.editando = reg || null; estado.confirmarData = '';
  $('gaveta-titulo').textContent = reg ? 'Editar lançamento' : 'Novo lançamento';
  $('f-desc').value = reg?.descricao || '';
  $('f-data').value = reg ? dataBR(reg.data) : dataBR(padraoData());
  $('f-valor').value = reg ? br(reg.centavos) : '';
  estado.grupoForm = reg?.grupo || 'Receita'; desenharGrupos();
  $('f-excluir').hidden = !reg;
  $('f-info').textContent = estado.demo ? 'Modo demonstração: nada é gravado em planilha.' : reg ? `Grava na linha ${reg.linha} da aba Lançamentos.` : 'Grava na próxima linha livre da aba Lançamentos.';
  $('f-erro').textContent = '';
  $('gaveta').hidden = false; $('gaveta-fundo').hidden = false;
  setTimeout(() => $('f-desc').focus(), 50);
}
function padraoData() { const hoje = new Date().toISOString().slice(0, 10); return hoje.slice(0, 7) === estado.mes ? hoje : estado.mes + '-01'; }
function fecharForm() { if (estado.ocupado) return; $('gaveta').hidden = true; $('gaveta-fundo').hidden = true; }
function desenharGrupos() {
  $('f-grupos').innerHTML = GRUPOS.map(g => `<button type="button" class="btn" data-g="${g}" aria-pressed="${g === estado.grupoForm}">${g}</button>`).join('');
  $('f-grupos').querySelectorAll('[data-g]').forEach(b => b.onclick = () => { estado.grupoForm = b.dataset.g; desenharGrupos(); });
}
function paraISO(t) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(t); if (!m) return '';
  const iso = `${m[3]}-${m[2]}-${m[1]}`; const d = new Date(iso + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === iso && iso >= '1900-01-01' ? iso : '';
}
async function executar(botao, acao, ok, alvoErro) {
  if (estado.ocupado) return; estado.ocupado = true; if (botao) botao.disabled = true;
  if (!estado.demo) statusSync('ocupado', 'Gravando na planilha…');
  try {
    await acao();
    if (!estado.demo) { await backend.recarregar(); estado.modificado = null; statusSync('ok', 'Sincronizado com a planilha'); }
    estado.ocupado = false; render(); toast(ok); return true;
  } catch (e) {
    estado.ocupado = false;
    try { if (!estado.demo) { await backend.recarregar(); render(); } } catch (_) {}
    (alvoErro || $('f-erro')).textContent = e.message || 'Falha ao gravar.'; if (!estado.demo) statusSync('erro', 'Falha ao gravar');
    if (!alvoErro && $('gaveta').hidden) toast(e.message);
    return false;
  } finally { estado.ocupado = false; if (botao) botao.disabled = false; }
}

/* ---------------- interface geral ---------------- */
let toastTimer;
function toast(t) { if (!t) return; const el = $('toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('on'), 2600); }
function aviso(t) { const el = $('aviso'); el.textContent = t; el.hidden = !t; }
function rota() { const v = (location.hash.match(/^#\/(\w+)/) || [])[1]; estado.vista = TITULOS[v] ? v : 'inicio'; render(); aviso(avisosDados()); $('vista').focus({ preventScroll: true }); window.scrollTo(0, 0); }

function ligarGeral() {
  window.addEventListener('hashchange', rota);
  $('mes').onchange = e => { if (e.target.value) { estado.mes = e.target.value; render(); aviso(avisosDados()); } };
  $('btn-novo').onclick = () => abrirForm(); $('btn-novo-m').onclick = () => abrirForm();
  $('gaveta-fechar').onclick = fecharForm; $('f-cancelar').onclick = fecharForm; $('gaveta-fundo').onclick = fecharForm;
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !$('gaveta').hidden) fecharForm();
    const digitando = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName);
    if (!digitando && $('gaveta').hidden && !$('app').hidden && (e.key === 'n' || e.key === 'N') && !e.ctrlKey && !e.metaKey) { e.preventDefault(); abrirForm(); }
  });
  $('f-data').oninput = e => { const d = e.target.value.replace(/\D/g, '').slice(0, 8); e.target.value = [d.slice(0, 2), d.slice(2, 4), d.slice(4)].filter(Boolean).join('/'); };
  $('f-valor').oninput = e => { const d = e.target.value.replace(/\D/g, '').slice(0, 12); e.target.value = d ? br(Number(d)) : ''; };
  $('form-lanc').onsubmit = e => {
    e.preventDefault(); $('f-erro').textContent = '';
    const data = paraISO($('f-data').value), centavos = Number($('f-valor').value.replace(/\D/g, '')), descricao = $('f-desc').value.trim();
    if (!descricao) return void ($('f-erro').textContent = 'Informe a descrição.');
    if (!data) return void ($('f-erro').textContent = 'Informe uma data válida no formato dd/mm/aaaa.');
    if (!(centavos > 0)) return void ($('f-erro').textContent = 'Informe um valor maior que zero.');
    const ano = +data.slice(0, 4), atual = new Date().getFullYear();
    if ((ano < atual - 3 || ano > atual + 2) && estado.confirmarData !== data) { estado.confirmarData = data; $('f-erro').textContent = `A data ${dataBR(data)} está longe do período atual. Confira e clique em Salvar de novo para confirmar.`; return; }
    const item = { data, descricao, grupo: estado.grupoForm, centavos };
    const original = estado.editando ? { ...estado.editando } : null;
    executar($('f-salvar'), async () => { await backend.salvar(item, original); estado.mes = data.slice(0, 7); }, original ? 'Lançamento atualizado.' : 'Lançamento salvo.').then(ok => { if (ok) { $('gaveta').hidden = true; $('gaveta-fundo').hidden = true; } });
  };
  $('f-excluir').onclick = () => {
    const reg = estado.editando; if (!reg) return;
    if ($('f-excluir').dataset.confirmar !== '1') { $('f-excluir').dataset.confirmar = '1'; $('f-excluir').textContent = 'Confirmar exclusão'; setTimeout(() => { $('f-excluir').dataset.confirmar = ''; $('f-excluir').textContent = 'Excluir'; }, 4000); return; }
    $('f-excluir').dataset.confirmar = ''; $('f-excluir').textContent = 'Excluir';
    executar($('f-excluir'), () => backend.excluir({ ...reg }), 'Lançamento excluído.').then(ok => { if (ok) { $('gaveta').hidden = true; $('gaveta-fundo').hidden = true; } });
  };
  $('btn-usuario').onclick = () => { const m = $('menu-usuario'); m.hidden = !m.hidden; $('btn-usuario').setAttribute('aria-expanded', String(!m.hidden)); };
  document.addEventListener('click', e => { if (!e.target.closest('.usuario')) $('menu-usuario').hidden = true; });
  $('btn-sair').onclick = sair;
}

function mostrarApp() {
  $('tela-login').hidden = true; $('app').hidden = false;
  const u = estado.usuario || { nome: 'Demonstração', email: 'dados de exemplo' };
  $('usuario-nome').textContent = u.nome; $('usuario-email').textContent = u.email;
  $('btn-usuario').textContent = (u.nome || '?').split(/\s+/).map(p => p[0]).slice(0, 2).join('').toUpperCase();
  $('link-planilha').href = estado.linkPlanilha; $('link-planilha').hidden = estado.demo;
  rota();
}

async function entrar() {
  const erro = $('login-erro'); erro.textContent = '';
  const b = $('btn-entrar'); b.disabled = true; b.textContent = 'Conectando…';
  try {
    await pedirToken(false);
    const u = await api('https://www.googleapis.com/oauth2/v3/userinfo');
    estado.usuario = { nome: u.name || u.email, email: u.email };
    try { localStorage.setItem('bahh.ultimoEmail', u.email); } catch (_) {}
    const f = await localizarOuCriarPlanilha();
    await carregar(); estado.modificado = f.modifiedTime;
    mostrarApp(); statusSync('ok', 'Sincronizado com a planilha'); agendarSync();
  } catch (e) {
    erro.textContent = e.message || 'Não foi possível entrar.';
  } finally { b.disabled = false; b.textContent = 'Entrar com Google'; }
}
function entrarDemo() { estado.demo = true; demo.iniciar(); mostrarApp(); statusSync('ok', 'Modo demonstração'); }
function sair() {
  clearInterval(estado.timer);
  if (estado.token && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(estado.token, () => {});
  location.hash = ''; location.reload();
}

/* ---------------- início ---------------- */
ligarGeral();
$('btn-entrar').onclick = entrar;
$('btn-demo').onclick = entrarDemo;
if (new URLSearchParams(location.search).has('demo')) entrarDemo(); else $('tela-login').hidden = false;
