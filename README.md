# App do Produtor

Aplicativo web (funciona no celular e pode ser instalado na tela inicial) para produtores rurais e técnicos:

- **Produtor:** cadastra plantios (área, cultura, variedade, pés, espaçamentos, gotejador, data), marca a adubação da semana como feita, lança aplicações e anotações, gastos e colheitas. O app calcula caixas por mil pés, preço médio, custo por pé, custo por caixa, lucro e carência das aplicações.
- **Técnico:** recebe um código de 6 letras. O produtor digita esse código no perfil e o técnico passa a ver os plantios dele, montar o plano de adubação semana a semana e acompanhar pendências e carências de todos os clientes.

## Como funciona por dentro

- Página estática (HTML, CSS e JavaScript), sem servidor próprio.
- **Firebase Authentication** (e-mail e senha) para as contas.
- **Cloud Firestore** para os dados, com cache local: funciona sem internet e sincroniza depois.
- `firestore.rules` garante que cada produtor só veja os próprios dados e que o técnico só veja os clientes vinculados a ele.

## Arquivos

| Arquivo | O que é |
|---|---|
| `index.html` | Página do app |
| `styles.css` | Visual (estilo "Gestão azul") |
| `js/app.js` | Telas e ligação com o Firebase |
| `js/calc.js` | Contas (semana do plantio, custos, carência) |
| `js/firebase-config.js` | Configuração pública do projeto Firebase `app-produtor-3b4b9` |
| `firestore.rules` | Regras de segurança do banco |
| `manifest.json`, `icone.svg` | Para instalar na tela inicial do celular |
| `testes/calc.test.mjs` | Testes das contas (`node testes/calc.test.mjs`) |

## Colocar no ar

1. **Regras de segurança:** no Firebase, abra Firestore Database → Regras, apague o que estiver lá, cole o conteúdo de `firestore.rules` e clique em Publicar. Sem isso o app não consegue ler nem gravar nada.
2. **Hospedagem:** opções
   - **GitHub Pages:** em Settings → Pages do repositório, escolha a branch `main` e a pasta `/ (root)`. No plano gratuito do GitHub, o Pages só funciona com repositório público. O código fica visível, mas os dados continuam protegidos pelas regras do Firestore.
   - **Firebase Hosting:** com o Firebase CLI instalado no computador, rode `firebase init hosting` e `firebase deploy` na pasta do app.
3. **Domínio autorizado:** em Authentication → Configurações → Domínios autorizados, adicione o endereço onde o app ficou (ex.: `agrogestao01.github.io`).

## Trocar o nome do app

O nome aparece em `APP_NOME` no começo de `js/app.js`, no `<title>` de `index.html` e em `manifest.json`.
