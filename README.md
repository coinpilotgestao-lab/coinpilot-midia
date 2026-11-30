# coinpilot-midia
Mídias públicas e fila de publicação do Instagram oficial da CoinPilot (@coinpilotbr).
- `midia/`: imagens e vídeos já aprovados (servidos pelo GitHub Pages para o Buffer buscar).
- `conteudo/fila.json`: o que será publicado e quando (aprovado → agendado → publicado / erro / bloqueado).
- `.github/workflows/agendar.yml`: de hora em hora agenda no Buffer o que vence nas próximas 72 h, com verificações
  (sem AliExpress, só links do site, sem dados pessoais, preços atuais, parceiro só com autorização) e sem duplicar.
  Falhas deixam a execução vermelha e o GitHub avisa por e-mail.

Nenhum segredo fica neste repositório: a chave do Buffer é um *secret* do GitHub Actions.
