# L'Oréal Paris Beauty Concierge

A responsive product-discovery and routine-building chatbot built with plain HTML, CSS, and JavaScript. The browser sends the conversation to `https://cloudflare-worker-1.jesse-hartman473.workers.dev/`, which calls the OpenAI Responses API using a secret stored on Cloudflare. The Worker enables OpenAI web search and returns clickable inline citations with each response. No API key is included in the frontend. The browser request includes the L'Oréal-only system prompt; the Worker forwards the conversation to OpenAI.

## Browse products and build a routine

- The `products.json` catalog imported from the [Project 9 starter](https://github.com/GCA-Classroom/09-prj-loreal-routine-builder) contains 35 product records from L'Oréal Group brands, with category, product description, and product image URL.
- Use the category filter or search box to browse the catalog. Search matches product names, brands, categories, and descriptions while respecting the selected category. Click a product card to select or unselect it, and use **Read product description** to expand its details. The selected-products list has a remove control for each item.
- The routine builder uses L'Oréal's `#ff003b` red and `#e3a535` gold accents alongside the existing black and ivory palette.
- Add up to five products to your edit and remove them any time.
- Select **Build my routine** to send only the chosen products' name, brand, category, and description as JSON with the chat context to the Worker. The generated routine appears in the chat. Follow-up chat messages use the full conversation history.
- Product selections are saved in local storage and restored after reloading the page. Individual products or the entire selection can be removed.
- Chat history stays in page memory for the active page session. The Worker accepts at most 100 messages and 100 KB per request to bound request size.
- Use the **RTL** control in the header to mirror the interface for right-to-left languages; it adjusts the page, catalog, selection panel, and chat layout.

## Run locally

1. Install [Wrangler](https://developers.cloudflare.com/workers/wrangler/) if it is not already available:

   ```sh
   npm install --save-dev wrangler
   ```

2. Add your OpenAI key as a local Worker secret in `.dev.vars` (this file is ignored by Git):

   ```text
   OPENAI_API_KEY=your-key
   ```

3. Start the local Worker:

   ```sh
   npx wrangler dev
   ```

   Open the local URL Wrangler prints. The Worker serves the site and handles chat requests at `/api/chat` and `POST /`.

## Deploy to Cloudflare Workers

1. Authenticate with Cloudflare:

   ```sh
   npx wrangler login
   ```

2. Add the API key as an encrypted Worker secret. Wrangler prompts for the value without adding it to a source file:

   ```sh
   npx wrangler secret put OPENAI_API_KEY
   ```

3. Deploy the site and Worker together:

   ```sh
   npx wrangler deploy
   ```

The Worker uses the secret only on the server and returns a generic error if OpenAI is unavailable. The deployed Worker must allow cross-origin `POST` requests from the site serving this frontend. Do not replace the Worker request with a browser-side OpenAI request or put a key in `script.js`.

After changing `worker.js`, redeploy it for web search and citations to become available on the live site.

For production, consider adding a Cloudflare rate-limiting rule to `/api/chat` and reviewing your OpenAI usage limits. The Worker validates request size and message shape, but rate limiting should be configured at the edge for the account and traffic pattern.
