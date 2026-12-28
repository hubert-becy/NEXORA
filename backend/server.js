'use strict';

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');

const app = express();
const port = Number(process.env.PORT || 3000);
const groqApiKey = process.env.GROQ_API_KEY;
const model = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet());
app.use(cors({
  origin: process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(',').map((value) => value.trim())
    : true,
  methods: ['GET', 'POST'],
  allowedHeaders: ['Content-Type'],
}));
app.use(express.json({ limit: '32kb' }));

const chatLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Trop de demandes. Réessaie dans une minute.' },
});

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'NEXORA AI' });
});

app.post('/api/chat', chatLimiter, async (req, res) => {
  if (!groqApiKey) {
    return res.status(503).json({ error: 'Le service IA NEXORA n’est pas encore configuré.' });
  }

  const messages = req.body?.messages;
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > 18) {
    return res.status(400).json({ error: 'La conversation est invalide.' });
  }

  const validRoles = new Set(['system', 'user', 'assistant']);
  let totalCharacters = 0;
  const normalizedMessages = [];

  for (const message of messages) {
    if (!message || !validRoles.has(message.role) || typeof message.content !== 'string') {
      return res.status(400).json({ error: 'Un message de la conversation est invalide.' });
    }

    const content = message.content.trim();
    if (!content || content.length > 12000) {
      return res.status(400).json({ error: 'Un message est vide ou trop long.' });
    }

    totalCharacters += content.length;
    normalizedMessages.push({ role: message.role, content });
  }

  if (totalCharacters > 30000 || !normalizedMessages.some((item) => item.role === 'user')) {
    return res.status(400).json({ error: 'La conversation dépasse la taille autorisée.' });
  }

  try {
    const providerResponse = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${groqApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: normalizedMessages,
        temperature: 0.55,
        max_tokens: 2048,
        stream: false,
      }),
      signal: AbortSignal.timeout(75000),
    });

    const providerData = await providerResponse.json().catch(() => ({}));
    if (!providerResponse.ok) {
      console.error('Groq API error:', providerResponse.status, providerData?.error?.type || 'unknown');
      if (providerResponse.status === 429) {
        return res.status(429).json({ error: 'Le service IA est momentanément très sollicité. Réessaie plus tard.' });
      }
      return res.status(502).json({ error: 'Le fournisseur IA est temporairement indisponible.' });
    }

    const answer = providerData?.choices?.[0]?.message?.content?.trim();
    if (!answer) {
      return res.status(502).json({ error: 'Le fournisseur IA a renvoyé une réponse vide.' });
    }

    return res.json({ answer });
  } catch (error) {
    console.error('NEXORA AI request failed:', error.name || 'Error');
    return res.status(502).json({ error: 'Impossible de contacter le fournisseur IA pour le moment.' });
  }
});

app.use((error, _req, res, _next) => {
  if (error?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'La demande est trop volumineuse.' });
  }
  console.error('Backend error:', error.name || 'Error');
  return res.status(500).json({ error: 'Une erreur interne est survenue.' });
});

app.listen(port, '0.0.0.0', () => {
  console.log(`NEXORA AI backend listening on port ${port}`);
});
