const SYSTEM_MESSAGE = `You are the L'Oréal Beauty Concierge and routine builder. Answer questions only about the generated routine or related beauty topics such as skincare, haircare, makeup, fragrance, and L'Oréal Group products. Politely redirect unrelated questions.

Use web search for every in-scope question to check current product information and beauty guidance. Prefer official L'Oréal and brand sources, distinguish current facts from general advice, and cite the sources returned by web search. Never claim information is current without checking a source.

When generating a routine, use only the product objects in the selected product JSON included with the user's request. Do not add or substitute products. Explain a sensible order and when to use each selected product. For follow-up questions, use the full conversation history and the generated routine for context. Do not invent ingredients, prices, availability, shade matches, or results. Ask a brief follow-up when needed; be concise and inclusive. Formulas vary by region, so suggest checking local product labels. Never diagnose medical conditions or promise results.`;

const jsonHeaders = { "Content-Type": "application/json; charset=utf-8" };

// Return JSON errors consistently without exposing upstream details or credentials.
function jsonError(message, status) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: jsonHeaders,
  });
}

// Only accept a short, well-formed chat history from the same site.
function isValidMessages(messages) {
  return (
    Array.isArray(messages) &&
    messages.length > 0 &&
    messages.length <= 100 &&
    messages.every(
      (message) =>
        message &&
        (message.role === "user" || message.role === "assistant") &&
        typeof message.content === "string" &&
        message.content.trim().length > 0 &&
        message.content.length <= 20_000,
    ) &&
    messages[messages.length - 1].role === "user"
  );
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname !== "/api/chat" && !(url.pathname === "/" && request.method === "POST")) {
      return env.ASSETS.fetch(request);
    }

    if (request.method !== "POST") {
      return jsonError("Use POST to send a chat message.", 405);
    }

    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) {
      return jsonError("Requests must come from this site.", 403);
    }

    if (!env.OPENAI_API_KEY) {
      return jsonError("The beauty concierge is not configured yet.", 503);
    }

    const contentLength = Number(request.headers.get("Content-Length") || 0);
    if (contentLength > 100_000) {
      return jsonError("This conversation is too long. Please start a new one.", 413);
    }

    let payload;
    try {
      const requestBody = await request.text();
      if (new TextEncoder().encode(requestBody).byteLength > 100_000) {
        return jsonError("This conversation is too long. Please start a new one.", 413);
      }
      payload = JSON.parse(requestBody);
    } catch {
      return jsonError("Please send a valid chat message.", 400);
    }

    const clientMessages = payload?.messages;
    const hasExpectedSystemPrompt =
      Array.isArray(clientMessages) &&
      clientMessages[0]?.role === "system" &&
      clientMessages[0]?.content === SYSTEM_MESSAGE;
    const messagesToValidate = hasExpectedSystemPrompt
      ? clientMessages.slice(1)
      : clientMessages;

    if (!isValidMessages(messagesToValidate)) {
      return jsonError("Please send a valid chat message.", 400);
    }

    const messages = messagesToValidate.map(({ role, content }) => ({ role, content }));

    try {
      const openAIResponse = await fetch("https://api.openai.com/v1/responses", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + env.OPENAI_API_KEY,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "gpt-6.2-astra",
          tools: [{ type: "web_search" }],
          tool_choice: "auto",
          input: [
            { role: "system", content: SYSTEM_MESSAGE },
            ...messages,
          ],
          max_output_tokens: 700,
        }),
      });

      if (!openAIResponse.ok) {
        console.error("OpenAI chat request failed with status:", openAIResponse.status);
        return jsonError("I couldn't get a reply just now. Please try again in a moment.", 502);
      }

      const data = await openAIResponse.json();
      let reply = "";
      const citations = [];
      for (const item of data.output || []) {
        if (item.type !== "message") continue;
        for (const content of item.content || []) {
          if (content.type !== "output_text" || typeof content.text !== "string") continue;
          if (reply) reply += "\n";
          const textOffset = reply.length;
          reply += content.text;
          for (const annotation of content.annotations || []) {
            if (
              annotation.type === "url_citation" &&
              typeof annotation.url === "string" &&
              annotation.url.startsWith("https://")
            ) {
              citations.push({
                title: typeof annotation.title === "string" ? annotation.title : annotation.url,
                url: annotation.url,
                ...(Number.isInteger(annotation.start_index) && Number.isInteger(annotation.end_index)
                  ? {
                      start_index: annotation.start_index + textOffset,
                      end_index: annotation.end_index + textOffset,
                    }
                  : {}),
              });
            }
          }
        }
      }

      if (!reply) {
        console.error("OpenAI response did not contain a message.");
        return jsonError("I couldn't prepare a reply just now. Please try again.", 502);
      }

      return new Response(JSON.stringify({ reply, citations }), {
        headers: jsonHeaders,
      });
    } catch (error) {
      console.error("OpenAI chat request could not be completed:", error);
      return jsonError("The beauty concierge is temporarily unavailable. Please try again.", 502);
    }
  },
};
