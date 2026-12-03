# Zorbix ERP plugin for Claude (and skills for ChatGPT)

The AI connector's skills (AIC-10, D-132). They teach an AI app which tool answers which question; the connector
itself is the MCP server at `/mcp` on the back-office origin (D-135).

- `.mcp.json`: the production connector. For staging, use `https://staging-app.zorbixtechnologies.com/mcp`.
- `skills/`: one folder per skill, each a `SKILL.md`.

**Claude:** install this folder as a plugin, or add the address as a custom connector and paste the skills into a
project's instructions.

**ChatGPT:** add the address under *Apps → Create* (developer mode), and paste `erp-basics` and the skills you need into
the GPT's or project's instructions.

Signing in uses the back-office shop code, username and password. The owner turns AI connections on under
*Settings → AI connections*.
