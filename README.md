# BAHH ERP

Sistema financeiro online no estilo ERP, com visual Glass. Cada módulo usa uma planilha Google como fonte de dados. Autor: Jairo da Silva · jairo@bahh.in

## Módulo ativo: Finanças Pessoais (Projeto A)

- **Login com Google.** Escopo `drive.file`: o app só acessa os arquivos que ele mesmo criou.
- **Primeiro acesso:** o app cria **"BAHH ERP — Meus dados"** no Drive do usuário, com as abas Orçamento, Lançamentos e Instruções. A planilha já vem com fórmulas, formatos BRL e dd/mm/aaaa, validação de grupo, data e valor, e cabeçalho protegido.
- **Lançamentos pelo app ou direto na planilha:** o app confere a cada 20 segundos, e ao voltar para a janela, se a planilha mudou.
- **Gravação conferida:** antes de editar ou excluir, o app relê a linha. Se ela mudou na planilha, avisa e recarrega.
- **Linhas inválidas** (data em texto, grupo fora da lista, valor inválido) são apontadas com o número da linha.
- **Telas:** Início (indicadores, Planejado × Realizado, saídas por grupo), Lançamentos (filtros e edição em painel lateral), Orçamento (pesos e mês da planilha) e Análise (6 meses).
- **Modo demonstração:** sem login, com dados de exemplo, em `/?demo`.
- **Celular:** barra inferior e botão "+". Pode ser instalado como aplicativo (PWA).
- **Atalho:** a tecla `N` abre um novo lançamento.

## Arquivos

`index.html`, `styles.css`, `app.js`, `icon.svg`, `manifest.webmanifest` e `vercel.json` (cabeçalhos de segurança). É um site estático: não tem etapa de build nem servidor.

## Publicação (Vercel)

1. Importe o repositório na Vercel. O framework é "Other", sem comando de build, e o diretório de saída é a raiz.
2. No Google Cloud (projeto `bahh-erp`), vá em Google Auth Platform › Clientes › **BAHH ERP Web** e adicione o endereço da Vercel (ex.: `https://bahh-erp.vercel.app`) em **Origens JavaScript autorizadas**.
3. Enquanto o app estiver em modo **Testando**, adicione cada aluno em Google Auth Platform › Público › Usuários de teste (até 100).

## Teste local

```
python3 -m http.server 8080
```

Abra `http://localhost:8080`. Essa origem já está autorizada no cliente OAuth.

## Próximos módulos

Negócios, Fluxo de Caixa, Precificação e Dashboard Gerencial, no mesmo padrão, cada um com as abas da sua planilha de curso.
