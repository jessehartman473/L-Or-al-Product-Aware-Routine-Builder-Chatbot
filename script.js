// Keep the full conversation in memory and persist selected product IDs locally.
const conversation = [];
const products = [];
const selectedProducts = new Map();
const WORKER_URL = "https://cloudflare-worker-1.jesse-hartman473.workers.dev/";
const MAX_SELECTED_PRODUCTS = 5;
const SELECTED_PRODUCTS_STORAGE_KEY = "loreal-routine-selected-products";
const SYSTEM_PROMPT = `You are the L'Oréal Beauty Concierge and routine builder. Answer questions only about the generated routine or related beauty topics such as skincare, haircare, makeup, fragrance, and L'Oréal Group products. Politely redirect unrelated questions.

Use web search for every in-scope question to check current product information and beauty guidance. Prefer official L'Oréal and brand sources, distinguish current facts from general advice, and cite the sources returned by web search. Never claim information is current without checking a source.

When generating a routine, use only the product objects in the selected product JSON included with the user's request. Do not add or substitute products. Explain a sensible order and when to use each selected product. For follow-up questions, use the full conversation history and the generated routine for context. Do not invent ingredients, prices, availability, shade matches, or results. Ask a brief follow-up when needed; be concise and inclusive. Formulas vary by region, so suggest checking local product labels. Never diagnose medical conditions or promise results.`;

const chatForm = document.getElementById("chatForm");
const userInput = document.getElementById("userInput");
const chatWindow = document.getElementById("chatWindow");
const sendButton = document.getElementById("sendBtn");
const categoryFilter = document.getElementById("categoryFilter");
const productSearch = document.getElementById("productSearch");
const productsContainer = document.getElementById("productsContainer");
const productCount = document.getElementById("productCount");
const selectedProductsList = document.getElementById("selectedProductsList");
const selectedCount = document.getElementById("selectedCount");
const selectionNotice = document.getElementById("selectionNotice");
const generateRoutineButton = document.getElementById("generateRoutine");
const clearSelectionsButton = document.getElementById("clearSelections");
const directionToggle = document.getElementById("directionToggle");

const categoryLabels = {
  cleanser: "Cleansers",
  moisturizer: "Moisturizers & treatments",
  skincare: "Skincare",
  haircare: "Haircare",
  makeup: "Makeup",
  "hair color": "Hair color",
  "hair styling": "Hair styling",
  "men's grooming": "Men's grooming",
  suncare: "Sun care",
  fragrance: "Fragrance",
};

// Add chat messages as text so product names and conversation content stay safe.
function addMessage(role, text, citations = []) {
  const message = document.createElement("article");
  message.className = `message ${role === "user" ? "user-message" : "assistant-message"}`;

  const label = document.createElement("p");
  label.className = "message-label";
  if (role === "user") {
    const previousLatestQuestion = chatWindow.querySelector(".latest-question");
    if (previousLatestQuestion) {
      previousLatestQuestion.classList.remove("latest-question");
      previousLatestQuestion.querySelector(".message-label").textContent = "YOU";
    }

    message.classList.add("latest-question");
    label.textContent = "YOUR LATEST QUESTION";
  } else {
    label.textContent = "YOUR BEAUTY CONCIERGE";
  }

  const bubble = document.createElement("p");
  bubble.className = "message-bubble";
  bubble.dir = "auto";
  const safeCitations = citations.filter(
    (citation) =>
      citation &&
      typeof citation.title === "string" &&
      typeof citation.url === "string" &&
      citation.url.startsWith("https://"),
  );
  const inlineCitations = safeCitations
    .filter(
      ({ start_index, end_index }) =>
        Number.isInteger(start_index) &&
        Number.isInteger(end_index) &&
        start_index >= 0 &&
        end_index > start_index &&
        end_index <= text.length,
    )
    .sort((first, second) => first.start_index - second.start_index);
  let textOffset = 0;
  inlineCitations.forEach(({ start_index, end_index, title, url }) => {
    if (start_index < textOffset) return;
    bubble.append(document.createTextNode(text.slice(textOffset, start_index)));
    const citationLink = document.createElement("a");
    citationLink.className = "inline-citation";
    citationLink.href = url;
    citationLink.target = "_blank";
    citationLink.rel = "noopener noreferrer";
    citationLink.title = title;
    citationLink.setAttribute("aria-label", `Read source: ${title}`);
    citationLink.textContent = text.slice(start_index, end_index);
    bubble.append(citationLink);
    textOffset = end_index;
  });
  bubble.append(document.createTextNode(text.slice(textOffset)));
  message.append(label, bubble);

  if (safeCitations.length > 0) {
    const sources = document.createElement("div");
    sources.className = "message-citations";
    const sourceLabel = document.createElement("p");
    sourceLabel.textContent = "Sources";
    const sourceList = document.createElement("ul");
    const uniqueCitations = [...new Map(safeCitations.map((citation) => [citation.url, citation])).values()];
    uniqueCitations.forEach(({ title, url }) => {
      const item = document.createElement("li");
      const link = document.createElement("a");
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = title;
      item.append(link);
      sourceList.append(item);
    });
    sources.append(sourceLabel, sourceList);
    message.append(sources);
  }

  chatWindow.append(message);
  chatWindow.scrollTop = chatWindow.scrollHeight;
  return message;
}

// Show an animated indicator while the Worker prepares a reply.
function showTypingIndicator() {
  const indicator = document.createElement("article");
  indicator.className = "message assistant-message";
  indicator.setAttribute("aria-label", "The beauty concierge is responding");

  const label = document.createElement("p");
  label.className = "message-label";
  label.textContent = "YOUR BEAUTY CONCIERGE";

  const bubble = document.createElement("div");
  bubble.className = "message-bubble typing-indicator";
  bubble.setAttribute("aria-hidden", "true");
  bubble.innerHTML = "<span></span><span></span><span></span>";

  indicator.append(label, bubble);
  chatWindow.append(indicator);
  chatWindow.scrollTop = chatWindow.scrollHeight;
  return indicator;
}

// Send the full conversation history to the deployed Worker.
async function sendMessage(messageText, includeSelectedProducts = false) {
  const cleanedMessage = messageText.trim();
  if (!cleanedMessage || sendButton.disabled) return;

  let selectedProductData = [];
  if (includeSelectedProducts) {
    selectedProductData = [...selectedProducts.values()].map(
      ({ name, brand, category, description }) => ({ name, brand, category, description }),
    );
    if (selectedProductData.length === 0) return;
  }

  addMessage("user", cleanedMessage);
  userInput.value = "";
  userInput.disabled = true;
  sendButton.disabled = true;
  generateRoutineButton.disabled = true;
  chatWindow.setAttribute("aria-busy", "true");
  const typingIndicator = showTypingIndicator();

  const currentUserMessage = {
    role: "user",
    content: includeSelectedProducts
      ? `${cleanedMessage}\n\nSelected product data (JSON):\n${JSON.stringify(selectedProductData)}`
      : cleanedMessage,
  };
  const requestMessages = [
    { role: "system", content: SYSTEM_PROMPT },
    ...conversation,
    currentUserMessage,
  ];

  try {
    const response = await fetch(WORKER_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: requestMessages }),
    });

    const responseText = await response.text();
    let data;
    try {
      data = JSON.parse(responseText);
    } catch {
      throw new Error("The beauty concierge sent an unreadable reply. Please try again.");
    }

    if (!response.ok) {
      throw new Error(data.error || "The beauty concierge is unavailable right now.");
    }

    const reply = data.reply ?? data.choices?.[0]?.message?.content;
    if (typeof reply !== "string" || !reply.trim()) {
      throw new Error("I couldn't prepare a reply just now. Please try again.");
    }

    const citations = Array.isArray(data.citations) ? data.citations : [];
    const sourceContext = citations.length
      ? `\n\nSources:\n${[...new Map(citations.map((citation) => [citation.url, citation])).values()].map(({ title, url }) => `- ${title}: ${url}`).join("\n")}`
      : "";
    conversation.push(currentUserMessage, { role: "assistant", content: `${reply}${sourceContext}` });
    addMessage("assistant", reply, citations);
  } catch (error) {
    addMessage(
      "assistant",
      error instanceof TypeError
        ? "I couldn't reach the beauty concierge. Please check your connection and try again."
        : error.message,
    );
  } finally {
    typingIndicator.remove();
    chatWindow.removeAttribute("aria-busy");
    userInput.disabled = false;
    sendButton.disabled = false;
    generateRoutineButton.disabled = selectedProducts.size === 0;
    userInput.focus();
  }
}

// Create one product card from the catalog data.
function createProductCard(product) {
  const card = document.createElement("article");
  card.className = "product-card";

  const isSelected = selectedProducts.has(product.id);
  if (isSelected) card.classList.add("is-selected");

  const selectButton = document.createElement("button");
  selectButton.className = "product-select";
  selectButton.type = "button";
  selectButton.dataset.productId = String(product.id);
  selectButton.setAttribute("aria-label", `${isSelected ? "Remove" : "Add"} ${product.brand} ${product.name} ${isSelected ? "from" : "to"} your selection`);

  const image = document.createElement("img");
  image.className = "product-image";
  image.src = product.image;
  image.alt = product.name;
  image.loading = "lazy";
  image.addEventListener("error", () => {
    image.hidden = true;
  });

  const details = document.createElement("div");
  details.className = "product-details";

  const brand = document.createElement("p");
  brand.className = "product-brand";
  brand.textContent = product.brand;

  const name = document.createElement("h3");
  name.className = "product-name";
  name.textContent = product.name;

  const category = document.createElement("p");
  category.className = "product-category";
  category.textContent = categoryLabels[product.category] || product.category;

  const selectionLabel = document.createElement("span");
  selectionLabel.className = "product-selection-label";
  details.append(brand, name, category, selectionLabel);
  selectButton.append(image, details);
  updateProductButton(selectButton, isSelected);

  const descriptionId = `product-description-${product.id}`;
  const descriptionToggle = document.createElement("button");
  descriptionToggle.className = "product-description-toggle";
  descriptionToggle.type = "button";
  descriptionToggle.setAttribute("aria-expanded", "false");
  descriptionToggle.setAttribute("aria-controls", descriptionId);
  descriptionToggle.textContent = "Read product description";

  const description = document.createElement("p");
  description.className = "product-description";
  description.id = descriptionId;
  description.textContent = product.description;
  description.hidden = true;

  card.append(selectButton, descriptionToggle, description);
  return card;
}

// Keep the product grid matched to the category and search controls.
function renderProducts() {
  const category = categoryFilter.value;
  const query = productSearch.value.trim().toLowerCase();
  const visibleProducts = products.filter((product) => {
    const matchesCategory = category === "all" || product.category === category;
    const searchableText = `${product.name} ${product.brand} ${product.category} ${product.description}`.toLowerCase();
    return matchesCategory && searchableText.includes(query);
  });

  productsContainer.replaceChildren();
  if (visibleProducts.length === 0) {
    const emptyState = document.createElement("p");
    emptyState.className = "catalog-empty";
    emptyState.textContent = products.length === 0
      ? "The product catalog could not be loaded. Please refresh to try again."
      : "No products match this search. Try another category or search term.";
    productsContainer.append(emptyState);
  } else {
    visibleProducts.forEach((product) => {
      productsContainer.append(createProductCard(product));
    });
  }

  productCount.textContent = `${visibleProducts.length} ${visibleProducts.length === 1 ? "product" : "products"}`;
}

// Reflect product selections in the catalog and the routine summary.
function updateProductButton(button, isSelected) {
  button.setAttribute("aria-pressed", String(isSelected));
  button.querySelector(".product-selection-label").textContent = isSelected
    ? "SELECTED · CLICK TO REMOVE"
    : "CLICK TO ADD";
  const card = button.closest(".product-card");
  if (card) card.classList.toggle("is-selected", isSelected);
}

function renderSelectedProducts() {
  selectedProductsList.replaceChildren();
  selectedCount.textContent = String(selectedProducts.size);
  generateRoutineButton.disabled = selectedProducts.size === 0 || sendButton.disabled;
  clearSelectionsButton.disabled = selectedProducts.size === 0;

  if (selectedProducts.size === 0) {
    const emptyState = document.createElement("p");
    emptyState.className = "selected-empty";
    emptyState.textContent = "Your edit is waiting to happen.";
    selectedProductsList.append(emptyState);
    return;
  }

  selectedProducts.forEach((product) => {
    const item = document.createElement("div");
    item.className = "selected-product";

    const details = document.createElement("div");
    const brand = document.createElement("span");
    brand.className = "selected-brand";
    brand.textContent = product.brand;
    const name = document.createElement("span");
    name.className = "selected-name";
    name.textContent = product.name;
    details.append(brand, name);

    const removeButton = document.createElement("button");
    removeButton.className = "remove-product";
    removeButton.type = "button";
    removeButton.dataset.removeProduct = String(product.id);
    removeButton.setAttribute("aria-label", `Remove ${product.name}`);
    removeButton.textContent = "×";

    item.append(details, removeButton);
    selectedProductsList.append(item);
  });
}

// Load the provided product catalog and create its category filters.
async function loadProducts() {
  try {
    const response = await fetch("products.json");
    if (!response.ok) throw new Error(`Catalog request failed (${response.status}).`);

    const catalog = await response.json();
    if (!Array.isArray(catalog.products)) {
      throw new Error("The product catalog has an unexpected format.");
    }

    products.push(
      ...catalog.products.filter(
        (product) =>
          Number.isInteger(product.id) &&
          typeof product.brand === "string" &&
          typeof product.name === "string" &&
          typeof product.category === "string" &&
          typeof product.description === "string" &&
          typeof product.image === "string" &&
          product.image.startsWith("https://"),
      ),
    );

    const categories = [...new Set(products.map((product) => product.category))].sort();
    categories.forEach((category) => {
      const option = document.createElement("option");
      option.value = category;
      option.textContent = categoryLabels[category] || category;
      categoryFilter.append(option);
    });
    renderProducts();
    restoreSelectedProducts();
  } catch (error) {
    renderProducts();
    productCount.textContent = "Catalog unavailable";
    console.error("Could not load the product catalog:", error);
  }
}

// Restore saved selections only after the current catalog has loaded.
function restoreSelectedProducts() {
  try {
    const savedIds = JSON.parse(localStorage.getItem(SELECTED_PRODUCTS_STORAGE_KEY) || "[]");
    if (!Array.isArray(savedIds)) {
      throw new Error("Saved product selections are not a list.");
    }

    savedIds
      .filter((id, index) => Number.isInteger(id) && savedIds.indexOf(id) === index)
      .slice(0, MAX_SELECTED_PRODUCTS)
      .forEach((id) => {
        const product = products.find((item) => item.id === id);
        if (product) selectedProducts.set(product.id, product);
      });

    renderSelectedProducts();
    renderProducts();
  } catch (error) {
    selectionNotice.textContent = "Saved selections could not be restored in this browser.";
    console.error("Could not restore saved product selections:", error);
  }
}

// Save IDs only; product details always come from the current catalog.
function saveSelectedProducts() {
  try {
    localStorage.setItem(
      SELECTED_PRODUCTS_STORAGE_KEY,
      JSON.stringify([...selectedProducts.keys()]),
    );
  } catch (error) {
    selectionNotice.textContent = "Selections changed, but this browser could not save them.";
    console.error("Could not save product selections:", error);
  }
}

// Handle product selection and removal with delegated click listeners.
productsContainer.addEventListener("click", (event) => {
  const button = event.target.closest("[data-product-id]");
  const descriptionToggle = event.target.closest(".product-description-toggle");
  if (descriptionToggle) {
    const expanded = descriptionToggle.getAttribute("aria-expanded") === "true";
    descriptionToggle.setAttribute("aria-expanded", String(!expanded));
    descriptionToggle.textContent = expanded ? "Read product description" : "Hide product description";
    const description = document.getElementById(descriptionToggle.getAttribute("aria-controls"));
    description.hidden = expanded;
    return;
  }
  if (!button) return;

  const productId = Number(button.dataset.productId);
  const product = products.find((item) => item.id === productId);
  if (!product) return;

  if (selectedProducts.has(productId)) {
    selectedProducts.delete(productId);
    selectionNotice.textContent = "";
  } else {
    if (selectedProducts.size >= MAX_SELECTED_PRODUCTS) {
      selectionNotice.textContent = "Your routine can include up to 5 products. Remove one to add another.";
      return;
    }
    selectedProducts.set(productId, product);
    selectionNotice.textContent = "";
  }

  renderSelectedProducts();
  saveSelectedProducts();
  updateProductButton(button, selectedProducts.has(productId));
  button.setAttribute(
    "aria-label",
    `${selectedProducts.has(productId) ? "Remove" : "Add"} ${product.brand} ${product.name} ${selectedProducts.has(productId) ? "from" : "to"} your selection`,
  );
});

selectedProductsList.addEventListener("click", (event) => {
  const button = event.target.closest("[data-remove-product]");
  if (!button) return;

  const productId = Number(button.dataset.removeProduct);
  const removedProduct = products.find((item) => item.id === productId);
  selectedProducts.delete(productId);
  selectionNotice.textContent = "";
  renderSelectedProducts();
  saveSelectedProducts();
  const productButton = productsContainer.querySelector(`[data-product-id="${productId}"]`);
  if (productButton) {
    updateProductButton(productButton, false);
    if (removedProduct) {
      productButton.setAttribute("aria-label", `Add ${removedProduct.brand} ${removedProduct.name} to your selection`);
    }
  }
});

categoryFilter.addEventListener("change", renderProducts);
productSearch.addEventListener("input", renderProducts);

directionToggle.addEventListener("click", () => {
  const isRightToLeft = document.documentElement.dir !== "rtl";
  document.documentElement.dir = isRightToLeft ? "rtl" : "ltr";
  directionToggle.setAttribute("aria-pressed", String(isRightToLeft));
  directionToggle.setAttribute(
    "aria-label",
    isRightToLeft ? "Switch to left-to-right layout" : "Switch to right-to-left layout",
  );
  directionToggle.textContent = isRightToLeft ? "LTR" : "RTL";
});

// Ask the advisor to build a routine from the current product selection.
generateRoutineButton.addEventListener("click", () => {
  if (selectedProducts.size === 0) return;
  document.getElementById("concierge").scrollIntoView({ block: "start" });
  sendMessage("Generate a personalized routine using only these selected products. Explain the order and when to use each one. If you need details about my skin, hair, or goals, ask me first.", true);
});

// Clear the selection and its saved copy together.
clearSelectionsButton.addEventListener("click", () => {
  selectedProducts.clear();
  selectionNotice.textContent = "";
  renderSelectedProducts();
  saveSelectedProducts();
  renderProducts();
});

// Let users send a message or ask a product follow-up from the chat.
chatForm.addEventListener("submit", (event) => {
  event.preventDefault();
  sendMessage(userInput.value);
});

// Keep the existing suggested questions connected to the concierge.
document.querySelectorAll("[data-prompt]").forEach((promptButton) => {
  promptButton.addEventListener("click", () => {
    userInput.value = promptButton.dataset.prompt;
    sendMessage(userInput.value);
  });
});

renderSelectedProducts();
loadProducts();
