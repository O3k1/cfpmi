import { WorkflowEntrypoint, WorkflowEvent, WorkflowStep } from 'cloudflare:workers';

export interface FeedbackPayload {
	id: string;
	text: string;
}

interface AnalysisResult {
	sentiment: 'positive' | 'neutral' | 'negative';
	summary: string;
}

export class FeedbackWorkflow extends WorkflowEntrypoint<Env, FeedbackPayload> {
	async run(event: WorkflowEvent<FeedbackPayload>, step: WorkflowStep) {
		const { id, text } = event.payload;

		const analysis = await step.do('analyze-feedback', async (): Promise<AnalysisResult> => {
			const response = (await this.env.AI.run(
				'@cf/meta/llama-3.1-8b-instruct' as keyof AiModels,
				{
					messages: [
						{
							role: 'system',
							content:
								'You are a customer feedback analyst. Analyze the feedback and respond ONLY with a valid JSON object containing exactly two keys: "sentiment" (must be strictly one of: "positive", "neutral", or "negative") and "summary" (a concise one-sentence summary under 25 words). Do not include markdown formatting or extra text.',
						},
						{
							role: 'user',
							content: text,
						},
					],
				}
			)) as { response?: string };

			const raw = (response?.response || '').trim();
			let sentiment: 'positive' | 'neutral' | 'negative' = 'neutral';
			let summary = text.slice(0, 120);

			try {
				const jsonMatch = raw.match(/\{[\s\S]*\}/);
				const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : raw) as {
					sentiment?: string;
					summary?: string;
				};
				const normalizedSentiment = (parsed.sentiment || '').toLowerCase().trim();
				if (
					normalizedSentiment === 'positive' ||
					normalizedSentiment === 'neutral' ||
					normalizedSentiment === 'negative'
				) {
					sentiment = normalizedSentiment;
				}
				if (parsed.summary && typeof parsed.summary === 'string') {
					summary = parsed.summary.trim();
				}
			} catch {
				const lower = raw.toLowerCase();
				if (lower.includes('positive')) sentiment = 'positive';
				else if (lower.includes('negative')) sentiment = 'negative';
				if (raw.length > 0) {
					summary = raw.replace(/^["'`]+|["'`]+$/g, '').slice(0, 160);
				}
			}

			return { sentiment, summary };
		});

		await step.do('save-to-d1', async () => {
			try {
				await this.env.DB.prepare(
					'INSERT INTO feedback (text, sentiment, summary) VALUES (?, ?, ?)'
				)
					.bind(text, analysis.sentiment, analysis.summary)
					.run();
			} catch {
				await this.env.DB.prepare(
					'INSERT INTO feedback (id, text, sentiment, summary) VALUES (?, ?, ?, ?)'
				)
					.bind(id, text, analysis.sentiment, analysis.summary)
					.run();
			}
		});

		return { id, ...analysis };
	}
}

const DEMO_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="UTF-8" />
	<meta name="viewport" content="width=device-width, initial-scale=1.0" />
	<title>The Feedback Sieve — Interactive Demo</title>
	<style>
		:root {
			--paper-bg: #f6f1e7;
			--paper-card: #fbf8f1;
			--paper-inset: #efe8da;
			--ink-primary: #1f1c18;
			--ink-secondary: #5a5246;
			--ink-muted: #857b6c;
			--border-rule: #d4cbb8;
			--border-strong: #3b352c;
			--accent-rust: #9e3b24;
			--pos-bg: #e4efe5;
			--pos-ink: #1e5631;
			--pos-border: #8ab896;
			--neu-bg: #ede8dc;
			--neu-ink: #4f483d;
			--neu-border: #b8ae99;
			--neg-bg: #f5e3e0;
			--neg-ink: #8a251b;
			--neg-border: #d4958d;
		}

		* {
			box-sizing: border-box;
		}

		body {
			margin: 0;
			padding: 2.5rem 1.25rem 4rem;
			background-color: var(--paper-bg);
			background-image: radial-gradient(rgba(59, 53, 44, 0.05) 1px, transparent 0);
			background-size: 20px 20px;
			color: var(--ink-primary);
			font-family: "Georgia", "Iowan Old Style", "Palatino Linotype", "Times New Roman", serif;
			line-height: 1.55;
		}

		.folio {
			max-width: 900px;
			margin: 0 auto;
			background: var(--paper-card);
			border: 2px solid var(--border-strong);
			box-shadow: 6px 6px 0 rgba(31, 28, 24, 0.12);
			padding: 2.25rem 2.5rem;
		}

		header {
			border-bottom: 3px double var(--border-strong);
			padding-bottom: 1.25rem;
			margin-bottom: 2rem;
		}

		.kicker {
			font-family: "Courier New", Courier, monospace;
			font-size: 0.78rem;
			letter-spacing: 0.12em;
			text-transform: uppercase;
			color: var(--accent-rust);
			font-weight: 700;
			margin-bottom: 0.35rem;
		}

		h1 {
			margin: 0;
			font-size: 2.15rem;
			font-weight: 700;
			letter-spacing: -0.02em;
		}

		.subtitle {
			margin: 0.5rem 0 0;
			color: var(--ink-secondary);
			font-size: 1rem;
			font-style: italic;
		}

		.pipeline-bar {
			display: flex;
			flex-wrap: wrap;
			gap: 0.5rem;
			margin-top: 1rem;
			font-family: "Courier New", Courier, monospace;
			font-size: 0.76rem;
			color: var(--ink-secondary);
		}

		.pipeline-chip {
			background: var(--paper-inset);
			border: 1px solid var(--border-rule);
			padding: 0.2rem 0.55rem;
		}

		.section-title {
			font-family: "Courier New", Courier, monospace;
			font-size: 0.85rem;
			letter-spacing: 0.08em;
			text-transform: uppercase;
			color: var(--ink-secondary);
			border-bottom: 1px solid var(--border-rule);
			padding-bottom: 0.4rem;
			margin: 0 0 1rem;
			display: flex;
			justify-content: space-between;
			align-items: center;
		}

		.intake-panel {
			background: var(--paper-inset);
			border: 1px solid var(--border-strong);
			padding: 1.25rem 1.4rem;
			margin-bottom: 2rem;
		}

		.sample-row {
			display: flex;
			flex-wrap: wrap;
			gap: 0.45rem;
			margin-bottom: 0.75rem;
			align-items: center;
		}

		.sample-label {
			font-family: "Courier New", Courier, monospace;
			font-size: 0.75rem;
			color: var(--ink-muted);
			margin-right: 0.25rem;
		}

		.sample-btn {
			background: var(--paper-card);
			border: 1px solid var(--border-rule);
			color: var(--ink-secondary);
			font-family: "Courier New", Courier, monospace;
			font-size: 0.74rem;
			padding: 0.22rem 0.55rem;
			cursor: pointer;
			transition: all 0.15s ease;
		}

		.sample-btn:hover {
			border-color: var(--border-strong);
			color: var(--ink-primary);
		}

		textarea {
			width: 100%;
			min-height: 110px;
			padding: 0.85rem;
			font-family: inherit;
			font-size: 1rem;
			color: var(--ink-primary);
			background: var(--paper-card);
			border: 1px solid var(--border-strong);
			resize: vertical;
			outline: none;
		}

		textarea:focus {
			box-shadow: inset 0 0 0 1px var(--accent-rust);
			border-color: var(--accent-rust);
		}

		.controls {
			display: flex;
			flex-wrap: wrap;
			justify-content: space-between;
			align-items: center;
			gap: 1rem;
			margin-top: 0.9rem;
		}

		.btn-primary {
			background: var(--ink-primary);
			color: var(--paper-card);
			border: 1px solid var(--ink-primary);
			padding: 0.6rem 1.35rem;
			font-family: "Courier New", Courier, monospace;
			font-size: 0.86rem;
			font-weight: 700;
			letter-spacing: 0.06em;
			text-transform: uppercase;
			cursor: pointer;
			transition: background 0.15s ease;
		}

		.btn-primary:hover:not(:disabled) {
			background: var(--accent-rust);
			border-color: var(--accent-rust);
		}

		.btn-primary:disabled {
			opacity: 0.6;
			cursor: wait;
		}

		.btn-secondary {
			background: transparent;
			color: var(--ink-secondary);
			border: 1px solid var(--border-strong);
			padding: 0.3rem 0.75rem;
			font-family: "Courier New", Courier, monospace;
			font-size: 0.75rem;
			text-transform: uppercase;
			cursor: pointer;
		}

		.btn-secondary:hover {
			background: var(--paper-inset);
			color: var(--ink-primary);
		}

		#status-box {
			margin-top: 1rem;
			padding: 0.75rem 1rem;
			border-left: 3px solid var(--accent-rust);
			background: var(--paper-card);
			font-family: "Courier New", Courier, monospace;
			font-size: 0.82rem;
			display: none;
		}

		#status-box.visible {
			display: block;
		}

		.ledger-list {
			display: flex;
			flex-direction: column;
			gap: 1rem;
		}

		.ledger-item {
			border: 1px solid var(--border-rule);
			background: var(--paper-card);
			padding: 1.1rem 1.25rem;
			transition: border-color 0.15s ease;
		}

		.ledger-item:hover {
			border-color: var(--border-strong);
		}

		.ledger-meta {
			display: flex;
			flex-wrap: wrap;
			justify-content: space-between;
			align-items: center;
			gap: 0.5rem;
			margin-bottom: 0.65rem;
			font-family: "Courier New", Courier, monospace;
			font-size: 0.76rem;
			color: var(--ink-muted);
		}

		.badge {
			display: inline-block;
			padding: 0.15rem 0.55rem;
			font-family: "Courier New", Courier, monospace;
			font-size: 0.72rem;
			font-weight: 700;
			text-transform: uppercase;
			letter-spacing: 0.08em;
			border: 1px solid transparent;
		}

		.badge.positive {
			background: var(--pos-bg);
			color: var(--pos-ink);
			border-color: var(--pos-border);
		}

		.badge.neutral {
			background: var(--neu-bg);
			color: var(--neu-ink);
			border-color: var(--neu-border);
		}

		.badge.negative {
			background: var(--neg-bg);
			color: var(--neg-ink);
			border-color: var(--neg-border);
		}

		.summary-line {
			font-weight: 700;
			color: var(--ink-primary);
			margin: 0 0 0.45rem;
			font-size: 1.02rem;
		}

		.raw-text {
			margin: 0;
			color: var(--ink-secondary);
			font-size: 0.94rem;
			border-left: 2px solid var(--border-rule);
			padding-left: 0.75rem;
			font-style: italic;
		}

		.empty-state {
			text-align: center;
			padding: 2.5rem 1rem;
			color: var(--ink-muted);
			font-style: italic;
			border: 1px dashed var(--border-rule);
		}

		@media (max-width: 640px) {
			.folio {
				padding: 1.35rem 1.15rem;
			}
			h1 {
				font-size: 1.65rem;
			}
		}
	</style>
</head>
<body>
	<main class="folio">
		<header>
			<div class="kicker">Cloudflare Workers &bull; Workflows &bull; Workers AI &bull; D1</div>
			<h1>The Feedback Sieve &mdash; Interactive Demo</h1>
			<p class="subtitle">Asynchronous customer feedback triage powered by Llama 3.1 8B Instruct &amp; Cloudflare D1.</p>
			<div class="pipeline-bar">
				<span class="pipeline-chip">1. POST /feedback</span>
				<span class="pipeline-chip">2. FeedbackWorkflow</span>
				<span class="pipeline-chip">3. @cf/meta/llama-3.1-8b-instruct</span>
				<span class="pipeline-chip">4. D1 Ledger (GET /api/feedback)</span>
			</div>
		</header>

		<section class="intake-panel" aria-labelledby="intake-heading">
			<h2 class="section-title" id="intake-heading">
				<span>Submit Customer Dispatch</span>
				<span>Endpoint: POST /feedback</span>
			</h2>

			<div class="sample-row">
				<span class="sample-label">Presets:</span>
				<button type="button" class="sample-btn" data-sample="The new edge caching cut our dashboard load time from 1.8s down to 140ms. Exceptional engineering work by the team!">Positive sample</button>
				<button type="button" class="sample-btn" data-sample="Invoice #4821 was generated on Tuesday, though we are still waiting on confirmation for the updated seat count.">Neutral sample</button>
				<button type="button" class="sample-btn" data-sample="Exporting CSV reports over 50MB times out every single afternoon with a 504 gateway error. This is blocking our weekly audit.">Negative sample</button>
			</div>

			<form id="feedback-form">
				<textarea
					id="feedback-text"
					name="text"
					placeholder="Enter raw customer feedback to sieve through the workflow..."
					required
				></textarea>
				<div class="controls">
					<span style="font-family: 'Courier New', monospace; font-size: 0.76rem; color: var(--ink-muted);">
						Dispatches trigger a durable Cloudflare Workflow instance.
					</span>
					<button type="submit" class="btn-primary" id="submit-btn">Dispatch to Sieve</button>
				</div>
			</form>

			<div id="status-box" role="status" aria-live="polite"></div>
		</section>

		<section aria-labelledby="ledger-heading">
			<h2 class="section-title" id="ledger-heading">
				<span>Processed D1 Ledger (Recent 20)</span>
				<button type="button" class="btn-secondary" id="refresh-btn">Refresh Ledger</button>
			</h2>
			<div id="ledger-container" class="ledger-list">
				<div class="empty-state">Loading archival records from D1...</div>
			</div>
		</section>
	</main>

	<script>
		const form = document.getElementById('feedback-form');
		const textarea = document.getElementById('feedback-text');
		const submitBtn = document.getElementById('submit-btn');
		const statusBox = document.getElementById('status-box');
		const ledgerContainer = document.getElementById('ledger-container');
		const refreshBtn = document.getElementById('refresh-btn');

		document.querySelectorAll('.sample-btn').forEach((btn) => {
			btn.addEventListener('click', () => {
				textarea.value = btn.getAttribute('data-sample') || '';
				textarea.focus();
			});
		});

		function escapeHtml(str) {
			return String(str ?? '')
				.replace(/&/g, '&amp;')
				.replace(/</g, '&lt;')
				.replace(/>/g, '&gt;')
				.replace(/"/g, '&quot;')
				.replace(/'/g, '&#39;');
		}

		async function loadFeedback() {
			try {
				const res = await fetch('/api/feedback');
				if (!res.ok) throw new Error('HTTP ' + res.status);
				const data = await res.json();
				const rows = Array.isArray(data) ? data : (data.items ?? data.results ?? []);
				const items = (Array.isArray(rows) ? rows : []).slice(0, 20);

				if (items.length === 0) {
					ledgerContainer.innerHTML = '<div class="empty-state">No feedback entries recorded yet. Submit a sample above to populate the sieve.</div>';
					return [];
				}

				ledgerContainer.innerHTML = items
					.map((item) => {
						const sentiment = ['positive', 'neutral', 'negative'].includes(String(item.sentiment || '').toLowerCase())
							? String(item.sentiment).toLowerCase()
							: 'neutral';
						const idStr = String(item.id ?? '').slice(0, 8);
						return \`
							<article class="ledger-item">
								<div class="ledger-meta">
									<span>
										<span class="badge \${sentiment}">\${escapeHtml(sentiment)}</span>
										&nbsp;#\${escapeHtml(idStr)}
									</span>
									<time>\${escapeHtml(item.created_at || 'Recorded in D1')}</time>
								</div>
								<p class="summary-line">\${escapeHtml(item.summary || 'Summary pending...')}</p>
								<blockquote class="raw-text">"\${escapeHtml(item.text || '')}"</blockquote>
							</article>
						\`;
					})
					.join('');
				return items;
			} catch (err) {
				ledgerContainer.innerHTML = '<div class="empty-state">Unable to query /api/feedback: ' + escapeHtml(err.message) + '</div>';
				return [];
			}
		}

		form.addEventListener('submit', async (e) => {
			e.preventDefault();
			const text = textarea.value.trim();
			if (!text) return;

			submitBtn.disabled = true;
			submitBtn.textContent = 'Dispatching...';
			statusBox.className = 'visible';
			statusBox.textContent = 'Submitting payload to POST /feedback...';

			try {
				const res = await fetch('/feedback', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ text }),
				});
				const data = await res.json();
				if (!res.ok) {
					throw new Error(data.error || 'Request failed with status ' + res.status);
				}

				const wfId = data.id || data.workflowId || data.instanceId || 'unknown';
				const entryId = data.feedbackId || wfId;
				statusBox.innerHTML =
					'<strong>202 Accepted</strong> &mdash; Workflow Instance ID: <code>' +
					escapeHtml(wfId) +
					'</code><br/><span id="poll-state">Awaiting Workers AI analysis &amp; D1 persistence...</span>';

				textarea.value = '';

				let attempts = 0;
				const maxAttempts = 12;
				const pollTimer = setInterval(async () => {
					attempts++;
					const items = await loadFeedback();
					const found = items.some((r) => r.id === entryId || r.text === text);
					const pollSpan = document.getElementById('poll-state');
					if (found) {
						clearInterval(pollTimer);
						if (pollSpan) {
							pollSpan.textContent = 'Completed — entry indexed in D1 ledger below.';
						}
					} else if (attempts >= maxAttempts) {
						clearInterval(pollTimer);
						if (pollSpan) {
							pollSpan.textContent = 'Workflow running in background. Click "Refresh Ledger" in a moment.';
						}
					}
				}, 1800);
			} catch (err) {
				statusBox.textContent = 'Error: ' + err.message;
			} finally {
				submitBtn.disabled = false;
				submitBtn.textContent = 'Dispatch to Sieve';
			}
		});

		refreshBtn.addEventListener('click', () => {
			loadFeedback();
		});

		loadFeedback();
	</script>
</body>
</html>`;

export default {
	async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
		const url = new URL(request.url);

		if (request.method === 'GET' && url.pathname === '/') {
			return new Response(DEMO_HTML, {
				headers: {
					'Content-Type': 'text/html; charset=UTF-8',
				},
			});
		}

		if (request.method === 'POST' && url.pathname === '/feedback') {
			let body: { text?: unknown };
			try {
				body = (await request.json()) as { text?: unknown };
			} catch {
				return Response.json({ error: 'Invalid JSON payload' }, { status: 400 });
			}

			const text = typeof body?.text === 'string' ? body.text.trim() : '';
			if (!text) {
				return Response.json({ error: 'Field "text" is required' }, { status: 400 });
			}

			const id = crypto.randomUUID();
			const instance = await env.FEEDBACK_WORKFLOW.create({
				params: { id, text },
			});

			return Response.json(
				{
					id: instance.id,
					workflowId: instance.id,
					feedbackId: id,
					status: 'accepted',
				},
				{ status: 202 }
			);
		}

		if (request.method === 'GET' && url.pathname === '/api/feedback') {
			const { results } = await env.DB.prepare(
				'SELECT * FROM feedback ORDER BY rowid DESC LIMIT 20'
			).all();
			return Response.json(Array.isArray(results) ? results : []);
		}

		return Response.json({ error: 'Not Found' }, { status: 404 });
	},
} satisfies ExportedHandler<Env>;
