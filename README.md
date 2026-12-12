# Agente de Voz — Agenda e CRM na Cloudflare

API usada pelas ferramentas webhook dos agentes da ElevenLabs.

## O que faz

- consulta horários livres na agenda real;
- agenda com bloqueio de conflito;
- remarca e cancela pelo telefone;
- registra e atualiza contatos no CRM;
- separa os dados por empresa usando o `agent_id` da ElevenLabs;
- registra auditoria de cada ação;
- cria as tabelas e as cinco empresas de demonstração automaticamente.

## Publicação

1. Crie um banco D1 chamado `agente-voz-crm`.
2. Coloque o `database_id` desse banco no `wrangler.toml`.
3. Conecte este repositório em **Workers & Pages** na Cloudflare.
4. Use o comando de deploy `npx wrangler deploy`.
5. Crie o segredo `VOICE_AGENT_WEBHOOK_SECRET` em **Settings > Variables and Secrets**.
6. Configure as ferramentas da ElevenLabs para chamar:
   - `/consultar_disponibilidade`
   - `/agendar_atendimento`
   - `/remarcar_atendimento`
   - `/cancelar_atendimento`
   - `/registrar_contato_crm`

Todas as ações exigem o cabeçalho `x-voice-agent-secret`.

## Teste local

```bash
npm test
```
