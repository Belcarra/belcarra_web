(function () {
  var yearEl = document.getElementById("year");
  if (yearEl) {
    yearEl.textContent = String(new Date().getFullYear());
  }

  var versionEls = document.querySelectorAll(".page-version");
  if (versionEls.length > 0) {
    var now = new Date();
    var yyyy = String(now.getFullYear());
    var mm = String(now.getMonth() + 1).padStart(2, "0");
    var dd = String(now.getDate()).padStart(2, "0");
    var dateStr = yyyy + "." + mm + "." + dd;
    versionEls.forEach(function (el) {
      el.textContent = dateStr;
    });
  }

  // Mobile navigation toggle
  var navToggle = document.getElementById("nav-toggle");
  var primaryNav = document.getElementById("primary-nav");
  if (navToggle && primaryNav) {
    navToggle.addEventListener("click", function () {
      var isExpanded = navToggle.getAttribute("aria-expanded") === "true";
      navToggle.setAttribute("aria-expanded", String(!isExpanded));
      primaryNav.classList.toggle("is-open", !isExpanded);
      navToggle.classList.toggle("is-active", !isExpanded);
    });

    document.addEventListener("click", function (e) {
      if (!primaryNav.contains(e.target) && !navToggle.contains(e.target) && primaryNav.classList.contains("is-open")) {
        navToggle.setAttribute("aria-expanded", "false");
        primaryNav.classList.remove("is-open");
        navToggle.classList.remove("is-active");
      }
    });
  }

  function escapeHtml(input) {
    return String(input)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  function renderInline(text) {
    var safe = escapeHtml(text);
    return safe
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (match, label, href) {
        var isExternal = /^https?:\/\//i.test(href);
        var targetAttr = isExternal ? ' target="_blank" rel="noreferrer"' : "";
        return '<a href="' + href + '"' + targetAttr + ">" + label + "</a>";
      })
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/`([^`]+)`/g, "<code>$1</code>");
  }

  var turnstileMeta = document.querySelector('meta[name="turnstile-site-key"]');
  var turnstileSiteKey = turnstileMeta ? (turnstileMeta.getAttribute("content") || "").trim() : "";
  var turnstileCallbacks = [];
  var turnstileScriptLoading = false;

  function mountTurnstile(slotEl, onReady) {
    if (!turnstileSiteKey || !slotEl) return;
    function renderWidget() {
      if (!window.turnstile || typeof window.turnstile.render !== "function") return;
      var widgetId = window.turnstile.render(slotEl, {
        sitekey: turnstileSiteKey,
        theme: "light",
      });
      onReady(widgetId);
    }
    if (window.turnstile) {
      renderWidget();
      return;
    }
    turnstileCallbacks.push(renderWidget);
    if (!turnstileScriptLoading) {
      turnstileScriptLoading = true;
      window.__belcarraTurnstileReady = function () {
        while (turnstileCallbacks.length > 0) {
          var cb = turnstileCallbacks.shift();
          cb();
        }
      };
      var script = document.createElement("script");
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=__belcarraTurnstileReady";
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
  }

  function getTurnstileToken(formEl, widgetId) {
    if (!turnstileSiteKey) return "";
    if (window.turnstile && widgetId !== null && typeof window.turnstile.getResponse === "function") {
      return window.turnstile.getResponse(widgetId) || "";
    }
    var hidden = formEl.querySelector('input[name="cf-turnstile-response"]');
    return hidden ? hidden.value : "";
  }

  function resetTurnstile(widgetId) {
    if (window.turnstile && widgetId !== null && typeof window.turnstile.reset === "function") {
      window.turnstile.reset(widgetId);
    }
  }

  // Contact form: the server chooses between two fixed recipient addresses.
  var contactForm = document.getElementById("contact-form");
  var contactStatus = document.getElementById("contact-status");
  var contactSubmit = document.getElementById("contact-submit");
  var contactSubmitText = document.getElementById("contact-submit-text");

  if (contactForm && contactStatus && contactSubmit) {
    var contactLoadedAt = Date.now();
    var contactTurnstileId = null;
    mountTurnstile(document.getElementById("contact-turnstile"), function (id) {
      contactTurnstileId = id;
    });

    contactForm.addEventListener("submit", function (e) {
      e.preventDefault();

      var nameInput = document.getElementById("contact-name");
      var emailInput = document.getElementById("contact-email");
      var companyInput = document.getElementById("contact-company");
      var typeInput = document.getElementById("contact-type");
      var subjectInput = document.getElementById("contact-subject");
      var messageInput = document.getElementById("contact-message");

      var payload = {
        name: nameInput ? nameInput.value.trim() : "",
        email: emailInput ? emailInput.value.trim() : "",
        company: companyInput ? companyInput.value.trim() : "",
        inquiry_type: typeInput ? typeInput.value : "info",
        subject: subjectInput ? subjectInput.value.trim() : "",
        message: messageInput ? messageInput.value.trim() : "",
        website: document.getElementById("contact-website").value,
        form_started_at: contactLoadedAt,
        cf_turnstile_response: getTurnstileToken(contactForm, contactTurnstileId),
      };

      if (!payload.email || !payload.message) {
        contactStatus.className = "form-status form-status-error";
        contactStatus.textContent = "Please fill in all required fields (email and message).";
        contactStatus.style.display = "block";
        return;
      }

      if (turnstileSiteKey && !payload.cf_turnstile_response) {
        contactStatus.className = "form-status form-status-error";
        contactStatus.textContent = "Please complete the verification check before sending.";
        contactStatus.style.display = "block";
        return;
      }

      contactSubmit.disabled = true;
      if (contactSubmitText) {
        contactSubmitText.textContent = "Sending...";
      }
      contactStatus.style.display = "none";

      fetch("/api/contact", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
        },
        body: JSON.stringify(payload),
      })
        .then(function (res) {
          return res.json().then(function (data) {
            return { ok: res.ok, status: res.status, data: data };
          });
        })
        .then(function (result) {
          contactSubmit.disabled = false;
          if (contactSubmitText) {
            contactSubmitText.textContent = "Send Message";
          }
          resetTurnstile(contactTurnstileId);

          if (result.ok && result.data && result.data.success) {
            contactStatus.className = "form-status form-status-success";
            contactStatus.textContent = result.data.message || "Thank you. Your message has been sent successfully.";
            contactStatus.style.display = "block";
            contactForm.reset();
            contactLoadedAt = Date.now();
          } else {
            contactStatus.className = "form-status form-status-error";
            contactStatus.textContent = (result.data && result.data.error) ?
              result.data.error :
              "Unable to deliver message at this time. Please try again later.";
            contactStatus.style.display = "block";
          }
        })
        .catch(function () {
          contactSubmit.disabled = false;
          if (contactSubmitText) {
            contactSubmitText.textContent = "Send Message";
          }
          resetTurnstile(contactTurnstileId);
          contactStatus.className = "form-status form-status-error";
          contactStatus.textContent = "Network error submitting form. Please verify your connection or try again.";
          contactStatus.style.display = "block";
        });
    });
  }

  // Evaluation form handling
  var evalForm = document.getElementById("eval-form");
  var evalStatus = document.getElementById("eval-status");
  var evalSubmit = document.getElementById("eval-submit");
  var evalSubmitText = document.getElementById("eval-submit-text");

  if (evalForm && evalStatus && evalSubmit) {
    var evalLoadedAt = Date.now();
    var evalTurnstileId = null;
    mountTurnstile(document.getElementById("eval-turnstile"), function (id) {
      evalTurnstileId = id;
    });

    var vidChoiceOwn = document.getElementById("vid-choice-own");
    var vidChoiceTest = document.getElementById("vid-choice-test");
    var vidPidInputs = document.getElementById("vid-pid-inputs");

    var dhcpChoiceEnabled = document.getElementById("dhcp-choice-enabled");
    var dhcpChoiceDisabled = document.getElementById("dhcp-choice-disabled");
    var dhcpSubnetContainer = document.getElementById("dhcp-subnet-container");

    function updateEvalToggles() {
      if (vidPidInputs && vidChoiceTest) {
        vidPidInputs.style.display = vidChoiceTest.checked ? "none" : "block";
      }
      if (dhcpSubnetContainer && dhcpChoiceDisabled) {
        dhcpSubnetContainer.style.display = dhcpChoiceDisabled.checked ? "none" : "block";
      }
    }

    if (vidChoiceOwn) vidChoiceOwn.addEventListener("change", updateEvalToggles);
    if (vidChoiceTest) vidChoiceTest.addEventListener("change", updateEvalToggles);
    if (dhcpChoiceEnabled) dhcpChoiceEnabled.addEventListener("change", updateEvalToggles);
    if (dhcpChoiceDisabled) dhcpChoiceDisabled.addEventListener("change", updateEvalToggles);

    evalForm.addEventListener("submit", function (e) {
      e.preventDefault();

      var nameInput = document.getElementById("eval-name");
      var positionInput = document.getElementById("eval-position");
      var emailInput = document.getElementById("eval-email");
      var companyInput = document.getElementById("eval-company");
      var subjectInput = document.getElementById("eval-subject");
      var messageInput = document.getElementById("eval-message");
      var vidInput = document.getElementById("eval-vid");
      var pidInput = document.getElementById("eval-pid");
      var subnetInput = document.getElementById("eval-dhcp-subnet");

      var osCheckboxes = evalForm.querySelectorAll('input[name="target_os"]:checked');
      var osList = [];
      for (var i = 0; i < osCheckboxes.length; i++) {
        osList.push(osCheckboxes[i].value);
      }

      var protoCheckboxes = evalForm.querySelectorAll('input[name="protocols"]:checked');
      var protoList = [];
      for (var j = 0; j < protoCheckboxes.length; j++) {
        protoList.push(protoCheckboxes[j].value);
      }

      var vidRadio = evalForm.querySelector('input[name="vid_choice"]:checked');
      var dhcpRadio = evalForm.querySelector('input[name="dhcp_choice"]:checked');

      var payload = {
        name: nameInput ? nameInput.value.trim() : "",
        position: positionInput ? positionInput.value.trim() : "",
        email: emailInput ? emailInput.value.trim() : "",
        company: companyInput ? companyInput.value.trim() : "",
        inquiry_type: "evaluation",
        subject: subjectInput ? subjectInput.value.trim() : "USBLAN Evaluation Kit Request",
        message: messageInput ? messageInput.value.trim() : "",
        target_os: osList.join(", "),
        protocols: protoList.join(", "),
        vid_choice: vidRadio ? vidRadio.value : "Own USB-IF VID and allocated PID(s)",
        vid: (vidChoiceTest && vidChoiceTest.checked) ? "" : (vidInput ? vidInput.value.trim() : ""),
        pid: (vidChoiceTest && vidChoiceTest.checked) ? "" : (pidInput ? pidInput.value.trim() : ""),
        dhcp_choice: dhcpRadio ? dhcpRadio.value : "Enabled",
        dhcp_subnet: (dhcpChoiceDisabled && dhcpChoiceDisabled.checked) ? "" : (subnetInput ? subnetInput.value.trim() : "169.254.1.1"),
        website: document.getElementById("eval-website") ? document.getElementById("eval-website").value : "",
        form_started_at: evalLoadedAt,
        cf_turnstile_response: getTurnstileToken(evalForm, evalTurnstileId),
      };

      if (!payload.name || !payload.position || !payload.email || !payload.company || !payload.subject || !payload.message) {
        evalStatus.className = "form-status form-status-error";
        evalStatus.textContent = "Please fill in all required fields (name, position, email, company, project name, and message).";
        evalStatus.style.display = "block";
        return;
      }

      if (osList.length === 0 || protoList.length === 0) {
        evalStatus.className = "form-status form-status-error";
        evalStatus.textContent = "Please select at least one target Windows OS and one USB networking protocol.";
        evalStatus.style.display = "block";
        return;
      }

      if (turnstileSiteKey && !payload.cf_turnstile_response) {
        evalStatus.className = "form-status form-status-error";
        evalStatus.textContent = "Please complete the verification check before submitting.";
        evalStatus.style.display = "block";
        return;
      }

      evalSubmit.disabled = true;
      if (evalSubmitText) {
        evalSubmitText.textContent = "Submitting Request...";
      }
      evalStatus.style.display = "none";

      fetch("/api/contact", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
        },
        body: JSON.stringify(payload),
      })
        .then(function (res) {
          return res.json().then(function (data) {
            return { ok: res.ok, status: res.status, data: data };
          });
        })
        .then(function (result) {
          evalSubmit.disabled = false;
          if (evalSubmitText) {
            evalSubmitText.textContent = "Submit Evaluation Driver Request →";
          }
          resetTurnstile(evalTurnstileId);

          if (result.ok && result.data && result.data.success) {
            evalStatus.className = "form-status form-status-success";
            evalStatus.textContent = result.data.message || "Thank you. Your evaluation request has been submitted successfully.";
            evalStatus.style.display = "block";
            evalForm.reset();
            evalLoadedAt = Date.now();
            updateEvalToggles();
          } else {
            evalStatus.className = "form-status form-status-error";
            evalStatus.textContent = (result.data && result.data.error) ?
              result.data.error :
              "Unable to deliver evaluation request at this time. Please email info@belcarra.com directly.";
            evalStatus.style.display = "block";
          }
        })
        .catch(function () {
          evalSubmit.disabled = false;
          if (evalSubmitText) {
            evalSubmitText.textContent = "Submit Evaluation Driver Request →";
          }
          resetTurnstile(evalTurnstileId);
          evalStatus.className = "form-status form-status-error";
          evalStatus.textContent = "Network error submitting request. Please verify your connection or email info@belcarra.com.";
          evalStatus.style.display = "block";
        });
    });
  }

  // Belcarra Technical Assistant
  function initChatWidget() {
    if (document.getElementById("chat-widget")) return;

    var widget = document.createElement("div");
    widget.id = "chat-widget";
    widget.className = "chat-widget";
    widget.innerHTML = [
      '<button id="chat-toggle" class="chat-toggle-btn" aria-label="Open Belcarra AI Assistant">',
      '  <svg class="chat-toggle-icon" viewBox="0 0 24 24"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H6l-2 2V4h16v12z"/></svg>',
      '  <span>Ask AI</span>',
      '</button>',
      '<div id="chat-panel" class="chat-panel" role="dialog" aria-label="Belcarra Technical Assistant">',
      '  <div class="chat-header">',
      '    <div class="chat-header-title">',
      '      <strong>Belcarra Technical Assistant</strong>',
      '      <span>Powered by Cloudflare Workers AI</span>',
      '    </div>',
      '    <button id="chat-close" class="chat-close-btn" aria-label="Close assistant">&times;</button>',
      '  </div>',
      '  <div id="chat-messages" class="chat-messages">',
      '    <div class="chat-msg chat-msg-bot">',
      '      <p>Hello! I can answer technical questions about Belcarra USBLAN drivers, Windows 11 AMD64/ARM64 support, USB networking protocols, and Linux gadget setup.</p>',
      '      <div class="chat-suggestions">',
      '        <button class="chat-chip" data-q="What platforms does Belcarra USBLAN support?">Platform support?</button>',
      '        <button class="chat-chip" data-q="What is the difference between CDC-NCM and RNDIS?">CDC-NCM vs RNDIS?</button>',
      '        <button class="chat-chip" data-q="How do I fix Device Manager error Code 10?">Fix Code 10 error?</button>',
      '        <button class="chat-chip" data-q="How do I completely uninstall USBLAN drivers?">Clean uninstall?</button>',
      '      </div>',
      '    </div>',
      '  </div>',
      '  <div class="chat-footer">',
      '    <form id="chat-form" class="chat-form">',
      '      <input type="text" id="chat-input" class="chat-input" placeholder="Ask a technical question..." maxlength="800" autocomplete="off" aria-label="Technical question">',
      '      <button type="submit" id="chat-send" class="chat-send-btn">Send</button>',
      '    </form>',
      '    <div class="chat-disclaimer">AI guidance from site documents; check the listed sources. Do not include confidential information.</div>',
      '  </div>',
      '</div>'
    ].join('\n');

    document.body.appendChild(widget);

    var toggleBtn = document.getElementById("chat-toggle");
    var panel = document.getElementById("chat-panel");
    var closeBtn = document.getElementById("chat-close");
    var form = document.getElementById("chat-form");
    var input = document.getElementById("chat-input");
    var messagesEl = document.getElementById("chat-messages");
    var sendBtn = document.getElementById("chat-send");
    var history = [];
    var chatBusy = false;

    function toggleChat(open) {
      var isOpen = typeof open === "boolean" ? open : !panel.classList.contains("is-open");
      panel.classList.toggle("is-open", isOpen);
      if (isOpen) {
        input.focus();
      }
    }

    toggleBtn.addEventListener("click", function () {
      toggleChat();
    });

    closeBtn.addEventListener("click", function () {
      toggleChat(false);
    });

    function appendMessage(role, text) {
      var msg = document.createElement("div");
      msg.className = "chat-msg " + (role === "user" ? "chat-msg-user" : "chat-msg-bot");
      if (role === "user") {
        msg.textContent = text;
      } else {
        var lines = text.split(/\r?\n/).filter(function (l) { return l.trim().length > 0; });
        var html = lines.map(function (line) {
          if (line.startsWith("- ") || line.startsWith("* ")) {
            return "<li>" + renderInline(line.substring(2)) + "</li>";
          }
          return "<p>" + renderInline(line) + "</p>";
        }).join("");
        if (html.includes("<li>")) {
          html = html.replace(/(<li>[\s\S]*?<\/li>)+/g, "<ul>$&</ul>");
        }
        msg.innerHTML = html || "<p>" + escapeHtml(text) + "</p>";
      }
      messagesEl.appendChild(msg);
      messagesEl.scrollTop = messagesEl.scrollHeight;
      return msg;
    }

    function showTypingIndicator() {
      var typing = document.createElement("div");
      typing.id = "chat-typing";
      typing.className = "chat-msg chat-msg-bot chat-typing";
      typing.innerHTML = '<span class="chat-typing-dot"></span><span class="chat-typing-dot"></span><span class="chat-typing-dot"></span>';
      messagesEl.appendChild(typing);
      messagesEl.scrollTop = messagesEl.scrollHeight;
    }

    function removeTypingIndicator() {
      var typing = document.getElementById("chat-typing");
      if (typing) typing.remove();
    }

    function handleSend(userText) {
      var text = (userText || input.value || "").trim();
      if (!text || chatBusy) return;
      if (text.length > 800) {
        appendMessage("assistant", "Please limit your question to 800 characters.");
        return;
      }
      chatBusy = true;
      messagesEl.querySelectorAll(".chat-chip").forEach(function (button) { button.disabled = true; });
      var controller = new AbortController();
      var deadline = setTimeout(function () { controller.abort(); }, 35000);

      appendMessage("user", text);
      input.value = "";
      input.disabled = true;
      sendBtn.disabled = true;
      showTypingIndicator();

      fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text, history: history }),
        signal: controller.signal,
      })
        .then(function (res) {
          return res.json().then(function (data) {
            return { ok: res.ok, data: data };
          });
        })
        .then(function (result) {

          var reply = (result.data && result.data.reply) || (result.data && result.data.error) || "Sorry, I was unable to generate a response. Please try again.";
          var messageEl = appendMessage("assistant", reply);
          if (result.ok && result.data.success && Array.isArray(result.data.sources)) {
            var sourceList = document.createElement("p");
            sourceList.className = "chat-sources";
            sourceList.appendChild(document.createTextNode("Site references: "));
            result.data.sources.slice(0, 8).forEach(function (source, index) {
              // Only local reference URLs from the generated corpus are permitted.
              if (typeof source.url !== "string" || !/^\/(?!\/)[a-zA-Z0-9/#._-]*$/.test(source.url)) return;
              var link = document.createElement("a");
              link.href = source.url;
              link.textContent = "[" + (index + 1) + "] " + source.title + (source.date ? " (" + source.date + ")" : "");
              if (index) sourceList.appendChild(document.createTextNode("; "));
              sourceList.appendChild(link);
            });
            if (result.data.sources.length) messageEl.appendChild(sourceList);
            messagesEl.scrollTop = messagesEl.scrollHeight;
          }

          if (result.ok && result.data && result.data.success === true && result.data.reply) {
            history.push({ role: "user", content: text });
            history.push({ role: "assistant", content: result.data.reply.slice(0, 1000) });
            if (history.length > 6) history = history.slice(-6);
          }
        })
        .catch(function (error) {
          appendMessage("assistant", error.name === "AbortError"
            ? "The assistant took too long to respond. Please try again."
            : "Unable to reach the assistant. Please try again or use Contact Us.");
        })
        .finally(function () {
          clearTimeout(deadline);
          chatBusy = false;
          removeTypingIndicator();
          input.disabled = false;
          sendBtn.disabled = false;
          messagesEl.querySelectorAll(".chat-chip").forEach(function (button) { button.disabled = false; });
          if (panel.classList.contains("is-open")) input.focus();
        });
    }

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      handleSend();
    });

    messagesEl.addEventListener("click", function (e) {
      var chip = e.target.closest(".chat-chip");
      if (chip && chip.dataset.q) {
        handleSend(chip.dataset.q);
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initChatWidget);
  } else {
    initChatWidget();
  }

  var announcementsRoot = document.getElementById("announcements");
  if (!announcementsRoot) {
    return;
  }

  function markdownToHtml(md) {
    var lines = md.split(/\r?\n/);
    var html = [];
    var inList = null; // 'ul' or 'ol'
    var inTable = false;
    var inCode = false;
    var codeLines = [];

    function closeList() {
      if (inList) {
        html.push(inList === "ol" ? "</ol>" : "</ul>");
        inList = null;
      }
    }

    function closeTable() {
      if (inTable) {
        html.push("</tbody></table></div>");
        inTable = false;
      }
    }

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var trimmed = line.trim();

      if (trimmed.startsWith("```")) {
        closeList();
        closeTable();
        if (inCode) {
          html.push("<pre><code>" + escapeHtml(codeLines.join("\n")) + "</code></pre>");
          codeLines = [];
          inCode = false;
        } else {
          inCode = true;
          codeLines = [];
        }
        continue;
      }

      if (inCode) {
        codeLines.push(line);
        continue;
      }

      if (!trimmed) {
        closeList();
        closeTable();
        continue;
      }

      // Markdown table row detection: starts and ends with |
      if (trimmed.startsWith("|") && trimmed.endsWith("|")) {
        closeList();
        var cells = trimmed.slice(1, -1).split("|").map(function (c) { return c.trim(); });
        var isSeparator = cells.every(function (c) { return /^:?-+:?$/.test(c); });
        if (isSeparator) {
          continue;
        }

        if (!inTable) {
          inTable = true;
          html.push('<div class="table-wrap"><table class="compare-table"><thead><tr>');
          for (var h = 0; h < cells.length; h++) {
            html.push("<th>" + renderInline(cells[h]) + "</th>");
          }
          html.push("</tr></thead><tbody>");
        } else {
          html.push("<tr>");
          for (var r = 0; r < cells.length; r++) {
            html.push("<td>" + renderInline(cells[r]) + "</td>");
          }
          html.push("</tr>");
        }
        continue;
      } else {
        closeTable();
      }

      // Headings
      if (trimmed.startsWith("### ")) {
        closeList();
        html.push("<h5>" + renderInline(trimmed.slice(4)) + "</h5>");
        continue;
      }
      if (trimmed.startsWith("## ")) {
        closeList();
        html.push("<h4>" + renderInline(trimmed.slice(3)) + "</h4>");
        continue;
      }
      if (trimmed.startsWith("# ")) {
        closeList();
        html.push("<h4>" + renderInline(trimmed.slice(2)) + "</h4>");
        continue;
      }

      // Unordered list
      if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
        if (inList !== "ul") {
          closeList();
          html.push("<ul>");
          inList = "ul";
        }
        html.push("<li>" + renderInline(trimmed.slice(2)) + "</li>");
        continue;
      }

      // Ordered list
      var olMatch = trimmed.match(/^(\d+)\.\s+(.*)$/);
      if (olMatch) {
        if (inList !== "ol") {
          closeList();
          html.push("<ol>");
          inList = "ol";
        }
        html.push("<li>" + renderInline(olMatch[2]) + "</li>");
        continue;
      }

      closeList();
      html.push("<p>" + renderInline(trimmed) + "</p>");
    }

    closeList();
    closeTable();
    if (inCode) {
      html.push("<pre><code>" + escapeHtml(codeLines.join("\n")) + "</code></pre>");
    }

    return html.join("");
  }

  function compareNewestFirst(a, b) {
    return new Date(b.date).getTime() - new Date(a.date).getTime();
  }

  function renderAnnouncement(entry, rawContent) {
    var article = document.createElement("article");
    article.className = "announcement";
    article.id = "announcement-" + entry.file.replace(/\.(md|html)$/, "");

    var heading = document.createElement("h3");
    heading.textContent = entry.title;

    var time = document.createElement("time");
    time.dateTime = entry.date;
    time.textContent = entry.date;

    var content = document.createElement("div");
    content.className = "content";
    if (entry.file && entry.file.toLowerCase().endsWith(".html")) {
      content.innerHTML = rawContent;
    } else {
      content.innerHTML = markdownToHtml(rawContent);
    }

    article.appendChild(heading);
    article.appendChild(time);
    article.appendChild(content);
    return article;
  }

  function showLoadError() {
    announcementsRoot.innerHTML = "<p>Announcements are temporarily unavailable. Please check back soon.<\/p>";
  }

  fetch("announcements/manifest.json")
    .then(function (res) {
      if (!res.ok) {
        throw new Error("Failed to load announcements manifest");
      }
      return res.json();
    })
    .then(function (manifest) {
      if (!Array.isArray(manifest) || manifest.length === 0) {
        announcementsRoot.innerHTML = "<p>No announcements published yet.<\/p>";
        return;
      }

      manifest.sort(compareNewestFirst);

      return Promise.all(
        manifest.map(function (entry) {
          return fetch("announcements/" + entry.file)
            .then(function (res) {
              if (!res.ok) {
                throw new Error("Failed to load announcement markdown");
              }
              return res.text();
            })
            .then(function (markdown) {
              return { entry: entry, markdown: markdown };
            });
        })
      ).then(function (items) {
        announcementsRoot.innerHTML = "";
        var INITIAL_VISIBLE_COUNT = 5;
        var hasHashTarget = window.location.hash.startsWith("#announcement-");
        var hashTargetId = hasHashTarget ? window.location.hash.slice(1) : null;
        var isExpanded = false;

        var container = document.createElement("div");
        container.className = "announcements-container";

        var olderContainer = document.createElement("div");
        olderContainer.className = "announcements-older";
        olderContainer.id = "announcements-older-list";

        items.forEach(function (item, index) {
          var el = renderAnnouncement(item.entry, item.markdown);
          if (index < INITIAL_VISIBLE_COUNT) {
            container.appendChild(el);
          } else {
            olderContainer.appendChild(el);
          }
        });

        announcementsRoot.appendChild(container);

        if (items.length > INITIAL_VISIBLE_COUNT) {
          var remainingCount = items.length - INITIAL_VISIBLE_COUNT;
          var toggleWrapper = document.createElement("div");
          toggleWrapper.className = "announcements-toggle-wrap";

          var toggleBtn = document.createElement("button");
          toggleBtn.type = "button";
          toggleBtn.className = "btn-announcements-toggle";
          toggleBtn.setAttribute("aria-expanded", "false");
          toggleBtn.setAttribute("aria-controls", "announcements-older-list");
          toggleBtn.innerHTML = 'Show Earlier Announcements (' + remainingCount + ' more) <span class="toggle-icon">↓</span>';

          function expandOlder() {
            isExpanded = true;
            olderContainer.classList.add("is-visible");
            toggleBtn.setAttribute("aria-expanded", "true");
            toggleBtn.innerHTML = 'Collapse Earlier Announcements <span class="toggle-icon">↑</span>';
          }

          function collapseOlder() {
            isExpanded = false;
            olderContainer.classList.remove("is-visible");
            toggleBtn.setAttribute("aria-expanded", "false");
            toggleBtn.innerHTML = 'Show Earlier Announcements (' + remainingCount + ' more) <span class="toggle-icon">↓</span>';
            announcementsRoot.scrollIntoView({ behavior: "smooth", block: "start" });
          }

          toggleBtn.addEventListener("click", function () {
            if (isExpanded) {
              collapseOlder();
            } else {
              expandOlder();
            }
          });

          announcementsRoot.appendChild(olderContainer);
          toggleWrapper.appendChild(toggleBtn);
          announcementsRoot.appendChild(toggleWrapper);

          // If a direct URL hash targets an announcement in the older set, expand automatically
          if (hashTargetId) {
            var targetEl = document.getElementById(hashTargetId);
            if (targetEl && olderContainer.contains(targetEl)) {
              expandOlder();
            }
          }
        }

        if (hashTargetId) {
          var target = document.getElementById(hashTargetId);
          if (target) target.scrollIntoView();
        }
      });
    })
    .catch(showLoadError);
})();
