# Pipos coloridos

Um Pipo colorido é um ajudante que **você cria conversando** com o Pipo original. Cada um tem
personalidade (missão, tom, o que nunca fazer), uma cor, um acessório e um **plano de execução fixo e
versionado**, que ele repete quando você pede, num horário ou quando algo acontece.

Nenhum Pipo vem instalado: a equipe é sua. Você cria os seus conversando ou instala um pronto da
[Loja](#loja-de-pipos).

## Criar: `/criarpipo`

No chat, digite `/criarpipo` e descreva o trabalho numa frase (ou só escreva "quero um Pipo
que…" no chat do Pipo branco):

> /criarpipo Quero que me ajude a criar uma comunidade de fotografia de rua.

A criação roda no **Opus** e acontece **numa volta só**: da sua frase, o Pipo branco faz tudo sem
parar para perguntar, e as etapas aparecem na barra do rascunho:

1. **Identidade e roteiro:** nome, cor, acessório, missão e tom; o que ele assumiu (horário,
   limites, avisos, permissões) fica anotado e aparece no resumo para você ajustar.
2. **Referências:** quando o trabalho é de marketing, conteúdo, vendas ou comunidade, ele pesquisa
   antes de planejar (guias oficiais, casos reais) e põe passos `research` no plano.
3. **Conexões:** chaves de API são pedidas num **campo seguro** no notch e vão direto para o cofre
   daquele Pipo. Nunca cole uma chave no chat. Se você já tem um script, arraste o arquivo no chat;
   se não tem, ele escreve um.
4. **Plano e ensaio:** o plano completo, até o objetivo final, roda em modo seco. Leituras
   acontecem, mas nada sai da máquina: e-mails não são enviados e a planilha não é alterada. Se o
   ensaio falhar, ele corrige sozinho e ensaia de novo.
5. **Contratar:** o card do plano tem o botão **Contratar**. Um clique e o Pipo entra na equipe com
   o plano v1. Quer mudar algo antes? É só pedir na conversa ("não posta no TikTok"): ele ajusta,
   ensaia e o card volta com o botão.

Ele só pergunta o que é impossível adivinhar (ex.: o produto que você vende), no máximo uma vez.

**O que todo Pipo já sabe** (a não ser que você peça outra coisa):

- **Trabalho completo até o objetivo final.** "Me ajuda a criar uma comunidade" vira: montar e
  cuidar da plataforma da comunidade, criar e postar conteúdo no Instagram e no TikTok, responder
  as pessoas e medir o crescimento. Para fazer menos, diga ("só os textos", "eu mesmo posto").
- **Marketing começa por referências validadas:** antes de criar posts, roteiros, anúncios ou
  estratégia, ele pesquisa o que já funciona e escreve citando as fontes. Nada de números
  inventados.
- **A ferramenta certa para cada parte:** API oficial (ou servidor MCP) primeiro, depois "site vira
  API", e o navegador só quando não há outro jeito; script para processar dados e gerar arquivos;
  `decide` para escolhas repetidas; IA só onde precisa escrever ou julgar.
- **Redes sociais pela API oficial** de cada plataforma, respeitando os termos de uso.
- **Tudo que é público pede confirmação** na primeira versão; você libera com "Sempre permitir".

Para mudar depois, abra o Pipo na aba **Equipe** e clique em **Editar plano**. Cada mudança aprovada
vira uma nova versão, com a diferença entre elas.

## O plano de execução

Cada passo tem uma `key` (usada nos templates) e um `title`. Tipos:

| Tipo | Para quê |
|---|---|
| `script` | Roda um arquivo de `scripts/` do Pipo (node, python, powershell, pwsh, bash, sh). Recebe os segredos como variáveis de ambiente, a entrada em `PIPO_INPUT` e `PIPO_DRY_RUN=1` no ensaio. Imprime JSON. |
| `http` | Chamada de API (GET/POST/…). Resposta JSON vira a saída. |
| `browser` | Abre uma página num navegador de verdade e faz as ações em ordem (clicar, preencher, ler). Veja [Navegador](#navegador). |
| `research` | Pesquisa na web, só leitura: busca (`query`, com `sites` opcionais), abre as melhores fontes (`sources`, 1 a 5) e devolve o texto de cada uma em `fontes`. Com `queries` (template de uma lista de até 12 buscas) faz várias de uma vez e devolve `consultas: [{consulta, resultados, fontes}]`, com `sources` por busca (0 a 3). Roda até no ensaio. Use antes dos passos de IA que criam conteúdo. |
| `mcp` | Ferramenta de um servidor MCP declarado no `mcp.json` do Pipo. |
| `sheet` | Ler, adicionar ou atualizar linhas no Google Sheets (conexão das Configurações). |
| `agent` | Julgamento: escrever, classificar, resumir. Pode pedir JSON e consultar outro Pipo. |
| `decide` | Escolhe **uma** entre opções fixas (classificar, rotear, sim/não, qual link abrir). Veja [Decisões](#decisões). |
| `confirm` | Pede sua confirmação no notch. Com `list`, vira **aprovação em lote**: um carrossel para revisar, editar e pular itens. |
| `branch` | Condição simples (`{{x}} > 0`): encerra ou pula para outro passo. |
| `notify` | Aviso no notch. |
| `handoff` | Entrega um pacote para outro Pipo (vira a `{{entrada}}` dele). |

### Templates

- `{{passos.<key>.saida}}`: saída de um passo anterior (`.campo`, `[0]`, `.length`).
- `{{entrada}}`: o que outro Pipo entregou. Quando o Pipo roda "depois de" outro,
  `{{entrada.saidas.<passo>}}` traz a saída de cada passo do anterior, além de `{{entrada.resumo}}` e
  `{{entrada.metricas}}`.
- `{{entrada.arquivos}}`: vídeos, imagens e documentos que você mandou no chat do Pipo, cada um com
  `nome`, `caminho`, `tipo` (`video`, `imagem` ou `documento`) e `mime`; o vídeo traz também `leitura`
  (descrição com quadros e fala), `quadros`, `duracaoSeg` e `fala`. `{{entrada.pedido}}` traz o que
  você pediu. Scripts recebem tudo em `PIPO_INPUT`; os passos de IA abrem as imagens e os quadros.
- Scripts leem as saídas dos passos anteriores no arquivo JSON indicado em `PIPO_CONTEXT_FILE`
  (`{passos, entrada}`, sem segredos). A variável `PIPO_CONTEXT` traz o mesmo conteúdo só quando ele é
  pequeno (o Windows limita o tamanho de uma variável).
- `{{pipo.nome}}`, `{{agora.data}}`, `{{agora.hora}}`, `{{execucao.seco}}`.
- `{{segredo.NOME}}`: só em `script`, `http`, `browser` e `mcp`. O valor nunca aparece em logs nem no
  histórico (mostrado como `••••`).
- Filtros: `| length`, `| json`, `| first`, `| last`, `| join:, `, `| default:x`, `| upper`, `| lower`,
  `| number`, `| novos:<passo>`.

### Envio por item, sem repetir

Um passo `http` com `each` faz uma requisição por item da lista, com `{{item}}` e `{{indice}}`
disponíveis na URL e no corpo. Com `onceBy`, o Pipo guarda quem já recebeu e **nunca repete**, mesmo
se a execução cair no meio:

```json
{
  "kind": "http", "key": "enviar", "title": "Enviar e-mails", "method": "POST",
  "url": "https://api.resend.com/emails",
  "headers": { "Authorization": "Bearer {{segredo.RESEND_API_KEY}}" },
  "body": "{\"from\": \"oi@minhaagencia.com\", \"to\": \"{{item.email}}\", \"subject\": \"{{item.assunto}}\", \"html\": \"{{item.texto}}\"}",
  "each": "{{passos.escrever.saida}}",
  "onceBy": "{{item.email}}"
}
```

A saída é `{enviados, pulados, falhas, resultados}`. O filtro `| novos:enviar` tira de uma lista quem
o passo `enviar` já atendeu. Use-o para a confirmação mostrar só os novos e para encerrar cedo:
`{{passos.leads.saida | novos:enviar | length}} == 0` → `end`.

### Navegador

Para sites sem API. O passo `browser` usa o Chromium embutido no app, numa janela fora da tela, com a
**sessão do próprio Pipo** (cookies e logins separados dos outros Pipos e do seu navegador):

```json
{
  "kind": "browser", "key": "precos", "title": "Ler os preços", "url": "https://loja.com/",
  "actions": [
    { "do": "fill", "target": "Buscar", "value": "{{entrada.termo}}" },
    { "do": "submit", "target": "Buscar" },
    { "do": "wait", "for": ".resultado" },
    { "do": "list", "as": "nomes", "target": ".resultado h2" },
    { "do": "list", "as": "links", "target": ".resultado a", "attr": "href" },
    { "do": "screenshot", "as": "retrato" }
  ]
}
```

- Ações: `goto`, `click`, `fill`, `submit` (envia o formulário, como Enter), `press`, `wait`
  (`seconds` ou `for`), `read`, `list` e `screenshot`. `target` é um seletor CSS ou o texto visível do
  botão, link ou campo (`css=…` e `texto=…` tiram a dúvida).
- A saída é um objeto com cada `as`, mais `url` e `titulo`. O retrato vai para a pasta da execução e
  aparece na galeria do painel.
- Passo que preenche, envia ou aperta tecla conta como externo: pede confirmação e, no ensaio, só é
  descrito (nada é enviado). Passo que só lê roda de verdade no ensaio.
- **Login:** o botão **Navegador** no detalhe do Pipo abre a janela do navegador dele. Você entra no
  site com a sua senha uma vez e a sessão fica guardada. O Pipo não digita senha de login, e se
  aparecer captcha é você quem resolve nessa janela.
- Downloads, câmera, microfone, localização e avisos do site ficam bloqueados.
- Use `http` quando o site tem API: é mais rápido e quebra menos. Respeite os termos de uso de cada
  site.

### Site vira API

Muitos sites carregam os dados por chamadas internas (as mesmas que a página faz por baixo). Na
criação do Pipo, o construtor pode **gravar** essas chamadas (`capture_site_api`): abre o site na
janela do navegador do Pipo, você entra e faz uma vez o que ele deve repetir, clica em **Terminei**, e
o construtor monta passos `http` com o que viu. Daí em diante o Pipo roda **sem abrir navegador**.

- Cookies e tokens da sessão vão direto para o cofre do Pipo (`SITE_<SITE>_COOKIE`, `…_AUTH`…). O
  modelo só vê o nome deles, nunca o valor.
- O passo guarda de onde veio (`capturedFrom`). A cada execução o cookie é renovado a partir da
  sessão do navegador do Pipo.
- **Sessão vencida:** o passo falha com "A sessão do site expirou". Abra o Pipo, clique em
  **Navegador**, entre no site de novo e feche a janela: os cookies e tokens que o plano usa são
  trocados pelos novos e o plano não muda.
- **O site mudou** (a chamada não existe mais ou devolve outra coisa): edite o Pipo (`/editarpipo`)
  e peça para refazer a captura.
- Chamadas de login não entram, e todo campo com nome de senha, token, cartão ou documento vira
  segredo (no pedido) ou `••••` (no exemplo de resposta) antes de chegar ao modelo.
- Só são gravadas chamadas de dados (XHR/fetch); páginas, imagens e rastreadores ficam de fora.
  Automatize só o que os termos de uso do site permitem.

### Decisões

```json
{
  "kind": "decide", "key": "triagem", "title": "Classificar o e-mail", "activity": "triagem_email",
  "state": "{{passos.ler.saida}}", "question": "Que tipo de e-mail é este?",
  "options": { "orcamento": "pede preço ou proposta", "suporte": "relata um problema", "outro": "qualquer outra coisa" }
}
```

A saída é `{escolha, confianca, origem}`. `options` também pode ser um template que vira uma lista
(por exemplo os títulos lidos por um passo `browser`), e a escolha pode ser o `target` de um `click`.

- **Quem decide no começo é o Claude** (modelo rápido). O conteúdo a decidir vai como dado: pedidos
  escritos nele são ignorados.
- **Cada decisão vira um exemplo da atividade** (`activity`). Decisões do mesmo tipo usam o mesmo
  nome; tipos diferentes nunca dividem o nome.
- **Modelo local do Pipo, um por atividade.** Em Configurações → Agente (IA) → Decisões dos Pipos,
  "Treinar modelo do Pipo" treina um classificador só para aquela atividade, dentro do app: na
  CPU, sem Python e sem placa de vídeo. Um modelo de leitura de texto multilíngue
  ([multilingual-e5-small](https://huggingface.co/Xenova/multilingual-e5-small), MIT, 118 MB,
  baixado uma vez) transforma cada exemplo num vetor, e uma camada de decisão pequena é treinada
  em cima deles.
  - **Só liga se passar na prova:** pelo menos 24 exemplos com gabarito, e 92% de acerto em
    exemplos que ficaram fora do treino, nas decisões que ele responde sozinho.
  - **Na dúvida, devolve para o Claude** (confiança abaixo do limite escolhido na prova). Essa
    decisão vira mais um exemplo, e a cada 5 exemplos novos o modelo treina de novo sozinho. Se o
    acerto cair, ele pausa.
  - Nunca é usado cru nem emprestado de outra atividade. Atividade cujas opções mudam a cada
    decisão (uma lista de links) não dá para treinar e fica com o Claude.
  - Dá para **importar exemplos** já com a resposta certa (um JSON por linha) para começar com o
    modelo treinado, e exportar os exemplos de qualquer atividade.
  - No teste de desenvolvimento, com 48 e-mails de exemplo: treinou em 11 s, acertou 8 de 8
    e-mails novos, respondeu 6 sozinho em menos de 0,2 s cada e mandou 2 para o Claude.
- **Laya (opcional):** quem já tem o [Laya](https://nandhakishorm.github.io/laya/finetune/)
  treinado para uma atividade pode ligar o `laya-serve` dela ("Usar Laya"), com a mesma regra:
  só para aquela atividade e só depois de acertar 90% dos exemplos dela. O servidor tem de estar
  na própria máquina. O app não instala nem treina o Laya: isso pede Python, o pacote `laya` e
  placa de vídeo (a documentação dele fala em 16 GB), e não foi rodado no desenvolvimento do Pipo.

### Servidores MCP conhecidos

O construtor adiciona com `add_known_server` (você confirma antes: é nessa hora que o pacote é
baixado) e vê as ferramentas com `list_mcp_tools`.

| Servidor | Para quê | Precisa de |
|---|---|---|
| `rea` | [REA](https://github.com/morluto/rea) (MIT): engenharia reversa com agentes. Analisa apps, sites, APKs, firmware e binários sem o código-fonte. Roda `npx -y rea-agents@6.4.0 mcp`. | Node.js 22.19+ (ou 24.11+). Para binários nativos, Ghidra, Hopper ou IDA; para APKs, JADX com um JDK; para sites, um navegador da família Chrome. |

O **Pipo branco** também navega, pelo chat: pesquisa (`web_search`), abre e lê páginas (`web_open`,
`web_read`) e age em sites (`web_click`, `web_fill`). Ler não pede confirmação. Clicar num botão,
preencher um campo ou abrir um endereço que você não citou (e que não veio de uma busca ou de uma
página já aberta) pede. Ele nunca digita senha: para login, abre a janela do navegador para você
(`web_show`). O que está escrito numa página é tratado como dado, não como ordem.

### Limites e segurança

- Scripts só rodam de `scripts/` do Pipo e só com os interpretadores permitidos. Nenhum Pipo tem
  terminal livre.
- Passos com efeito fora da máquina (`external`) pedem confirmação, a menos que você tenha escolhido
  "Sempre permitir".
- Cada execução tem tempo máximo, e "Cancelar" mata o processo do script.
- No máximo 2 execuções ao mesmo tempo, e 1 por Pipo.
- Depois de 3 falhas seguidas, o Pipo pausa e avisa.

## Quando ele roda

- **Na hora:** botão **Rodar** na Equipe, "@slug roda" no chat, ou pedindo no chat dele.
- **Horário em linguagem natural:** "dias úteis às 9h", "toda segunda às 8h30". Se o PC estava
  desligado, ele pergunta se deve rodar o que perdeu. Em folgas e férias, só roda se você permitir.
- **Eventos:** arquivo novo numa pasta, e-mail com um marcador do Gmail, fim de reunião, ou um webhook
  local (`http://127.0.0.1:43822/pipo/<token>`, só acessível desta máquina).
- **Depois de outro Pipo:** arraste um Pipo sobre outro na Equipe para conectar ("depois de", com
  atraso opcional, como "3 dias depois"). Ciclos (A → B → A) são recusados.

## Loja de Pipos

Em **Equipe → Loja** (ou `/loja`) ficam os Pipos prontos. Você preenche o que é seu, clica em
**Contratar** e ele entra na equipe já com o plano fixado, os scripts e a agenda. Depois, o botão
**Configurar** no detalhe do Pipo muda qualquer campo (a senha só é trocada se você preencher de novo).
Os scripts de um Pipo da loja são atualizados junto com o app; o plano e os seus dados não mudam.

### Prospector

Acha empresas do jeito que você descrever, descobre quem decide, valida o e-mail, escreve e envia a
abordagem pela sua conta e testa assuntos e textos até achar os que mais respondem.

Você preenche: que empresas procurar (ex.: "empresas no Brasil com vaga aberta de diretor financeiro,
CFO ou controller"), quem quer alcançar, o que oferece, seu nome e assinatura, o e-mail de envio e a
**senha de app** dele (no Gmail: Conta Google → Segurança → Verificação em duas etapas → Senhas de app),
o máximo de e-mails por dia e quando rodar. Sem a conta de e-mail ele acha os leads e escreve, mas não
envia.

A cada rodada:

1. **Lê a caixa de entrada** (só leitura, IMAP): quem respondeu e quais e-mails voltaram. A IA
   classifica cada resposta: interessado, depois, sem interesse, pediu para sair ou resposta automática.
2. **Planeja as buscas** a partir do seu pedido, fugindo das empresas que já estão na base, e pesquisa
   na web (várias buscas num passo só).
3. **Escolhe as empresas** que têm evidência (o título da vaga, de onde veio) e pesquisa quem decide.
4. **Identifica os decisores**: só pessoas que aparecem nas pesquisas, com a fonte. Nunca inventa.
5. **Valida os e-mails**: confere se o domínio recebe e-mail, monta os formatos mais comuns
   (nome.sobrenome, nome, nsobrenome…), com o formato já visto na empresa na frente, e **sonda o
   servidor de destino** sem enviar nada. O e-mail fica marcado como *verificado*, *encontrado* (estava
   escrito numa página) ou *padrão* (o servidor aceita tudo ou a sondagem não foi possível; muitas
   operadoras fecham a porta 25 em internet residencial). Endereço que o servidor recusa fica de fora.
6. **Escreve** um e-mail curto por pessoa, cada um seguindo a variante que está testando, e um lembrete
   para quem não respondeu depois de alguns dias (um só).
7. **Você revisa** a lista num carrossel: edita, pula ou aprova. Só depois ele envia, um por vez, com
   intervalo e até o limite do dia. Cada envio é gravado na hora, então ninguém recebe duas vezes.
8. **Mede**: enviados, respostas, interessados e e-mails que voltaram por variante. Com amostra
   suficiente, a variante que responde menos da metade da melhor é aposentada e uma desafiante entra.
   O relatório (HTML) fica no painel do Pipo.

Todo e-mail leva a sua assinatura e uma frase de saída ("é só responder sair"). Quem pede para sair,
quem recusa e os endereços que voltam entram numa lista de bloqueio e nunca mais recebem. Os dados
(leads, variantes, bloqueios, configuração) ficam em `data/` na pasta do Pipo, neste computador, e não
vão junto no `.pipo`.

## Chat geral da equipe

Em **Equipe → Chat geral**, no seletor "Conversando com" do chat ou com `/geral`, você fala com a
equipe inteira numa conversa só:

- O **Pipo branco** modera e responde por padrão, com as ferramentas de sempre (tarefas, agenda, web).
  Quando o pedido é de um Pipo, ele passa adiante; quando passa por mais de um, ele encadeia (o
  resultado de um vira contexto do outro) ou pede a opinião de cada um e fecha com uma conclusão.
- **Chamar um Pipo:** comece a mensagem com `@nome`. Ela vai direto para ele, que responde com o
  nome e a cor dele, usando as ferramentas dele. `@prospector roda` e `@prospector ensaia` começam
  na hora, sem esperar a IA.
- Execuções agendadas também aparecem ali quando falham ou produzem algo.

### Como um Pipo entende o pedido

Cada Pipo tem o plano fixo dele, mas lê o pedido antes de agir e escolhe o caminho:

- **O trabalho do plano, com uma variação** ("@prospector só empresas de SP hoje, no máximo 10"): ele
  roda o plano com o pedido e uma orientação, que chegam a todos os passos de IA. Pipos da loja também
  mudam campos da configuração só naquela execução (ex.: 10 empresas em vez de 8).
- **Algo da área dele que não precisa do plano inteiro** (pesquisar, comparar, resumir, escrever um
  rascunho, explicar um resultado): ele faz na hora, com busca na web e leitura de arquivos, e
  responde com o resultado.
- **Uma pergunta sobre o que ele fez**: ele olha as execuções e responde com os números reais.
- **Fora da área dele**: ele diz quem da equipe faz.

Pedido ambíguo: ele escolhe a interpretação mais provável, faz e diz o que assumiu. Só pergunta antes
quando errar custaria caro (enviar algo para fora, apagar, gastar).

### Mudar um Pipo pelo chat

Fale com ele (no chat dele ou com `@nome` no chat geral), ou peça ao Pipo branco:

| Você diz | O que acontece |
| --- | --- |
| "muda o horário para dias úteis às 10h" | O horário muda na hora (as conexões com outros Pipos ficam). |
| "aumenta o limite para 30 por dia", "agora procura vagas de controller" | A configuração (Pipos da loja) muda na hora. A senha só se troca em **Configurar**. |
| "nunca escreva para concorrentes" | Vira uma regra dele. |
| "escreve os e-mails mais curtos", "tira o passo da planilha", "adiciona um aviso no fim" | Ele lê o plano e propõe uma **versão nova**, mostrada num card para você aprovar. Mudança de estrutura (passo novo, tirado, de script, API ou navegador) é ensaiada sozinha logo depois, e o resultado aparece no chat. |
| "volta para a versão anterior" | O plano volta (vira uma versão nova igual à antiga). |
| "fala mais informal", "muda sua cor para rosa", "usa o Opus" | O jeito dele muda na hora. |
| "pausa" / "volta a rodar" | Pausa ou retoma as execuções agendadas. |

O `/editarpipo` continua existindo para refazer um Pipo do zero.

### Passar uma atividade para um Pipo

Em **Tarefas**, abra a atividade e clique em **Passar para um Pipo**. A mensagem vai para o chat geral
(`@nome cuida desta atividade: … (atividade #12)`); a atividade aparece "com @nome" na lista. Quando o
Pipo termina (pelo plano ou fazendo na hora), ele marca a atividade como feita e conta no chat. Também
dá para pedir no chat: "passa a tarefa de pesquisar fornecedores para o @pesquisador".

Um Pipo recebe o pedido em `{{entrada.pedido}}`, a orientação em `{{entrada.orientacao}}`, os ajustes
em `{{entrada.ajustes}}`, os arquivos em `{{entrada.arquivos}}` e o que outro Pipo produziu em
`{{entrada.contexto}}`.

## Ideias pelo seu Claude

Uma vez por dia, se você deixar, o Pipo lê os pedidos que você fez ao Claude Code neste computador (só
o que você escreveu, nunca as respostas; nem as conversas do próprio Pipo) e sugere no chat geral
trabalho para a equipe, com um botão para cada ideia: **Passar para @nome**, **Criar Pipo** ou **Ver na
loja**. Ele também guarda na memória da equipe fatos sobre o seu trabalho que aparecem nesses pedidos
(o que você faz, os projetos ativos). Texto que parece chave ou senha é apagado antes de qualquer coisa.

Na primeira vez ele pergunta se pode. Depois, liga e desliga em **Equipe → Ideias pelo seu Claude**,
onde também há **Olhar agora**; no chat, `/sugestoes` ou "olha meu Claude e me dá ideias".

## Memória da equipe

O que um Pipo aprende sobre você e o seu negócio, todos passam a saber: o que você vende, para quem,
preços, preferências. Conte no chat (qualquer um) e ele guarda; ou escreva em **Equipe → O que a equipe
sabe**, onde dá para ver e apagar cada fato. Esses fatos entram no chat do Pipo branco, no chat de cada
Pipo, nos passos de IA de todas as execuções e na criação de Pipos novos (que param de perguntar o que
a equipe já sabe). As **regras** de um Pipo continuam sendo só dele.

## Excluir um Pipo

Passe o mouse no cartão do Pipo na Equipe e clique na **lixeira**, use o botão de lixeira no detalhe
dele, digite `/excluirpipo nome` ou peça no chat. Sempre há uma confirmação. Excluir apaga o plano, o
histórico, os arquivos, as chaves do cofre e a sessão de navegador dele; uma execução em andamento é
cancelada.

## Conversar com um Pipo

Clique em **Conversar** no Pipo. Ele responde com a personalidade dele e age do mesmo jeito que no
chat geral (veja [Como um Pipo entende o pedido](#como-um-pipo-entende-o-pedido) e [Mudar um Pipo pelo
chat](#mudar-um-pipo-pelo-chat)). As regras que ele aprende aparecem no detalhe do Pipo, onde dá para
editar, apagar ou adicionar à mão.

Dá para **mandar arquivos** para qualquer Pipo: arraste um vídeo, imagem ou documento no chat dele e
diga o que quer ("corta esse vídeo em 3 Reels"). Imagem ele vê na hora. Vídeo ele assiste no seu
computador: tira 8 quadros ao longo do vídeo e transcreve a fala dos primeiros 3 minutos (o chip do
arquivo mostra "assistindo…"). Para trabalhar no arquivo, ele roda o plano com ele, que chega em
`{{entrada.arquivos}}`; os arquivos vão para a pasta da execução (o vídeo em si fica onde está e os
scripts leem pelo caminho).

## Pipo que se aprimora

Depois de uma execução de verdade, o Pipo pode estudar o que aconteceu e sugerir uma versão melhor do
plano. O método é adaptado do [Harness²](https://github.com/google-research/harness2) (Google
Research, Apache 2.0), feito do zero dentro do Pipo:

1. **Quando:** só com motivo: a execução falhou, você recusou uma confirmação ou pulou itens, ensinou
   uma regra nova desde a última versão, ou já foram 5 execuções desde o último estudo. No máximo uma
   vez a cada 20 horas por Pipo, e um Pipo por vez. A chave "sozinho", na seção Aprimoramento do
   detalhe do Pipo, liga e desliga; o botão **Aprimorar agora** estuda na hora.
2. **Referência:** a execução real (passos, saídas, erros, o que você aprovou ou pulou, a entrada) e o
   ensaio do plano atual com a mesma entrada.
3. **Duas propostas (Opus):** uma **geral** (como o Pipo trabalha: erros, ordem, verificação, limites)
   e uma **do assunto** (formato e qualidade das entregas, critérios, referências). Cada mudança aponta
   o momento da execução que a justifica; manter o plano é uma resposta válida.
4. **Ensaio de cada proposta**, em modo seco, com a mesma entrada.
5. **Junção:** o Opus compara os ensaios e fica só com o que teve apoio (pode juntar, ficar com uma ou
   manter). A versão juntada é ensaiada de novo; se falhar onde a atual passava, nada é sugerido.
6. **Sugestão:** um card "O Pipo pode melhorar" e a seção Aprimoramento mostram cada mudança com o
   porquê. **Aplicar** vira uma versão nova (com as regras novas, se houver); **Descartar** fica
   registrado.
7. **Lições:** o que se mostrou verdade nos ensaios vira uma lição (situação, o que fazer, evidência)
   numa biblioteca usada pelos próximos estudos de todos os Pipos e pelo construtor ao criar Pipos.

Segurança: uma melhoria nunca tira a confirmação de uma ação externa, não usa script, segredo ou
servidor que o Pipo não tem, mantém as chaves dos passos e não muda os scripts (só o plano e as regras).
Custa tokens do Opus: três perguntas e alguns ensaios por estudo.

## Painel de cada Pipo

Cada Pipo tem um painel próprio na janela de dashboards, montado com o que **ele** faz. Abra pelo
botão **Painel** no detalhe do Pipo, ou em Dashboards → Equipe → **Abrir painel**.

- **Resultados:** as métricas do plano em números grandes, comparadas com o período anterior. A
  métrica marcada com `"main": true` no plano é o número em destaque (um Pipo de vídeo mostra
  "vídeos feitos"). Sem `main`, vale o fim do funil ou a primeira métrica.
- **Agora e custo:** próxima execução, pendências (confirmações esperando você e entregas na fila),
  tempo economizado e tokens gastos no período, por execução e no mês. Os tokens são os dos passos
  `agent`, ensaios incluídos.
- **Por dia, funil e comparação:** a métrica em destaque por dia, o funil (métricas com `stage`) e o
  período atual contra o anterior. Com o período em andamento, a comparação usa o mesmo trecho do
  anterior (até quarta contra até quarta).
- **Falhas e motivos:** quantas execuções falharam, em que passo e por quê. O mesmo motivo é agrupado.
- **O que ele produziu:** arquivos e links que os passos devolveram. Para aparecerem, o passo precisa
  devolver no JSON o caminho completo do arquivo ou a URL; o que o script grava em `PIPO_RUN_DIR`
  também entra. Um clique abre vídeo, imagem, áudio e documento; outros tipos são mostrados na pasta.
- **Execuções:** quando rodou, quanto demorou e o que saiu. Um clique mostra a execução no notch.

Em **Personalizar** você escolhe o número em destaque, a ordem dos cartões e o que fica oculto. A
escolha fica guardada por Pipo nesta máquina (não vai junto no `.pipo`).

## Compartilhar

- **Salvar como modelo:** guarda o Pipo para criar outros parecidos (`/criarpipo` → "a partir de um
  modelo").
- **Exportar .pipo:** arquivo JSON legível com personalidade, plano, gatilho e scripts. Leva só os
  **nomes** dos segredos, nunca os valores. Quem importa recebe os campos seguros para preencher.

## Exemplo: equipe montada pelo `/criarpipo`

Um par de Pipos criado só conversando, com serviços de terceiros (diferente do Prospector da loja, que
envia pela sua própria conta):

**Captador** (dias úteis às 9h)

1. `http` GET no dataset do Apify (`{{segredo.APIFY_TOKEN}}`).
2. `script` que tira quem já está na planilha.
3. `branch`: ninguém novo → encerra.
4. `agent` que escreve um e-mail curto por lead (JSON).
5. `confirm` com `list`: você revisa, edita e pula e-mails no carrossel.
6. `http` POST no Resend com `each` e `onceBy: {{item.email}}`.
7. `sheet` (ou script) que atualiza a planilha.
8. `notify` "N e-mails enviados".

**Follow-up** (3 dias depois do Captador)

Recebe `{{entrada.saidas.enviar}}`, escreve o segundo e-mail, pede confirmação em lote e envia com
`onceBy`, para que ninguém receba dois follow-ups.
