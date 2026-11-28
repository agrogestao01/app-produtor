# Agro Gestão

Aplicativo web (funciona no celular e pode ser instalado na tela inicial) para produtores rurais e técnicos:

- **Produtor:** cadastra plantios (área, cultura, variedade, pés, espaçamentos, gotejador, data), marca a adubação da semana como feita, lança aplicações e anotações, gastos e colheitas. O app calcula caixas por mil pés, preço médio, custo por pé, custo por caixa, lucro e carência das aplicações.
- **Técnico:** recebe um código de 6 letras. O produtor digita esse código no perfil e o técnico passa a ver os plantios dele, montar o plano de adubação semana a semana e acompanhar pendências e carências de todos os clientes.

## Programas de adubação

Na aba Adubação, o técnico (ou o produtor sem técnico) escolhe um programa. O app cria os dias de adubação de hoje em diante: dose por planta × número de pés, nos dias da semana do programa (semana 1 = dias 1 a 7 após o transplante; bioestimulantes sem dia definido caem na segunda). Cada dia pode ser editado ou deletado, e o produtor marca o dia como feito. "Ajustar um produto" muda a dose de um produto a partir de uma semana e mostra antes o efeito em N, P₂O₅, K₂O, Ca e Mg.

Para atualizar os programas: exporte do Gerador de Adubação no mesmo formato e rode `python3 ferramentas/converter.py exportacao.txt js/programas.js`. A unidade de cada produto (g ou mL) fica em `UNIDADES`, no fim de `js/programas.js`.

## Administrador

O dono do sistema pode ver todos os produtores e técnicos e trocar o técnico de cada produtor. Para tornar uma conta administradora: no Firebase, em Firestore Database → Dados, crie a coleção `admins` com um documento cujo ID é o UID da conta (Authentication → Usuários). O documento pode ficar vazio. Só dá para fazer isso pelo console; o app não deixa ninguém se tornar administrador sozinho.

Na aba **Todos** do administrador, cada técnico tem caixinhas do que pode ver nos clientes: **Adubação** e **Aplicações** (ligadas por padrão) e **Financeiro** (gastos, colheitas e lucro; desligado por padrão). As regras do Firestore bloqueiam de verdade o que estiver desmarcado.

## Como funciona por dentro

- Página estática (HTML, CSS e JavaScript), sem servidor próprio.
- **Firebase Authentication** (e-mail e senha) para as contas.
- **Cloud Firestore** para os dados, com cache local: os lançamentos feitos sem sinal aparecem na hora e sobem sozinhos quando a internet volta (o app mostra um aviso no topo).
- **Service worker** (`sw.js`) guarda os arquivos do app para ele abrir mesmo sem sinal.
- `firestore.rules` garante que cada produtor só veja os próprios dados e que o técnico só veja os clientes vinculados a ele.

## Arquivos

| Arquivo | O que é |
|---|---|
| `index.html` | Página do app |
| `styles.css` | Visual (estilo "Gestão azul") |
| `js/app.js` | Telas e ligação com o Firebase |
| `js/calc.js` | Contas (semana do plantio, custos, carência, geração do plano e nutrientes) |
| `js/programas.js` | Programas de adubação (g ou mL por planta, semana a semana) e garantias dos produtos |
| `js/firebase-config.js` | Configuração pública do projeto Firebase `app-produtor-3b4b9` |
| `firestore.rules` | Regras de segurança do banco |
| `manifest.json`, `icone.svg` | Para instalar na tela inicial do celular |
| `sw.js` | Guarda o app no celular para abrir sem internet |
| `testes/calc.test.mjs` | Testes das contas (`node testes/calc.test.mjs`) |

## Colocar no ar

1. **Regras de segurança:** no Firebase, abra Firestore Database → Regras, apague o que estiver lá, cole o conteúdo de `firestore.rules` e clique em Publicar. Sem isso o app não consegue ler nem gravar nada.
2. **Hospedagem:** opções
   - **GitHub Pages:** em Settings → Pages do repositório, escolha a branch `main` e a pasta `/ (root)`. No plano gratuito do GitHub, o Pages só funciona com repositório público. O código fica visível, mas os dados continuam protegidos pelas regras do Firestore.
   - **Firebase Hosting:** com o Firebase CLI instalado no computador, rode `firebase init hosting` e `firebase deploy` na pasta do app.
3. **Domínio autorizado:** em Authentication → Configurações → Domínios autorizados, adicione o endereço onde o app ficou (ex.: `agrogestao01.github.io`).

## Trocar o nome do app

O nome aparece em `APP_NOME` no começo de `js/app.js`, no `<title>` de `index.html` e em `manifest.json`.
