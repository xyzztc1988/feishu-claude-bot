const express = require('express');
const axios = require('axios');

const app = express();
app.use(express.json());

const FEISHU_APP_ID = process.env.FEISHU_APP_ID;
const FEISHU_APP_SECRET = process.env.FEISHU_APP_SECRET;
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;

const conversationHistory = {};
const processedEvents = new Set();

async function getTenantAccessToken() {
  const res = await axios.post('https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal', {
    app_id: FEISHU_APP_ID,
    app_secret: FEISHU_APP_SECRET,
  });
  return res.data.tenant_access_token;
}

async function sendFeishuMessage(receiveId, receiveIdType, text) {
  const token = await getTenantAccessToken();
  await axios.post(
    'https://open.feishu.cn/open-apis/im/v1/messages',
    {
      receive_id: receiveId,
      msg_type: 'text',
      content: JSON.stringify({ text }),
    },
    {
      headers: { Authorization: `Bearer ${token}` },
      params: { receive_id_type: receiveIdType },
    }
  );
}

async function callClaude(userId, userMessage) {
  if (!conversationHistory[userId]) {
    conversationHistory[userId] = [];
  }
  conversationHistory[userId].push({ role: 'user', content: userMessage });
  if (conversationHistory[userId].length > 20) {
    conversationHistory[userId] = conversationHistory[userId].slice(-20);
  }

  const res = await axios.post(
    'https://api.anthropic.com/v1/messages',
    {
      model: 'claude-sonnet-4-20250514',
      max_tokens: 1024,
      system: '你是一个有帮助的AI助手，名叫Claude，由Anthropic创建。请用用户使用的语言回复。',
      messages: conversationHistory[userId],
    },
    {
      headers: {
        'x-api-key': ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
        'Content-Type': 'application/json',
      },
    }
  );

  const reply = res.data.content[0].text;
  conversationHistory[userId].push({ role: 'assistant', content: reply });
  return reply;
}

app.post('/webhook', async (req, res) => {
  const body = req.body;

  if (body.challenge) {
    return res.json({ challenge: body.challenge });
  }

  const event = body.event;
  const header = body.header;

  if (header?.event_id && processedEvents.has(header.event_id)) {
    return res.json({ code: 0 });
  }
  if (header?.event_id) {
    processedEvents.add(header.event_id);
    setTimeout(() => processedEvents.delete(header.event_id), 600000);
  }

  if (header?.event_type !== 'im.message.receive_v1') {
    return res.json({ code: 0 });
  }
  if (event?.sender?.sender_type === 'app') {
    return res.json({ code: 0 });
  }
  if (event?.message?.message_type !== 'text') {
    return res.json({ code: 0 });
  }

  res.json({ code: 0 });

  try {
    const messageContent = JSON.parse(event.message.content);
    let userText = (messageContent.text || '').replace(/@\S+/g, '').trim();
    if (!userText) return;

    const userId = event.sender.sender_id.open_id;
    const chatId = event.message.chat_id;
    const chatType = event.message.chat_type;
    const receiveId = chatType === 'p2p' ? userId : chatId;
    const receiveIdType = chatType === 'p2p' ? 'open_id' : 'chat_id';

    const reply = await callClaude(userId, userText);
    await sendFeishuMessage(receiveId, receiveIdType, reply);
  } catch (err) {
    console.error('Error:', err?.response?.data || err.message);
  }
});

app.get('/', (req, res) => res.send('Feishu Claude Bot is running!'));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
