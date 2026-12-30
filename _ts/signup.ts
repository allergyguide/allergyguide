// _ts/signup.ts
import {
	createClient,
	isAuthRetryableFetchError,
	type Session,
} from "@supabase/supabase-js";
import { html, nothing, render, type TemplateResult } from "lit-html";
import {
	SETUP_ALREADY_COMPLETE_MESSAGE,
	setupAccount,
} from "./core/auth/setup-account";

declare const __SUPABASE_URL__: string;
declare const __SUPABASE_PUBLISHABLE_KEY__: string;

const supabase = createClient(__SUPABASE_URL__, __SUPABASE_PUBLISHABLE_KEY__);
const mountNode = document.getElementById("signup-mount");

type OnboardingState =
	| "LOADING"
	| "CONFIRM"
	| "ALREADY_SETUP"
	| "SETUP"
	| "SUCCESS"
	| "ERROR";

// Invite links carry the single-use token here, so only a click on Continue spends it, not a mail scanner opening the link
const inviteTokenHash = new URLSearchParams(window.location.hash.slice(1)).get(
	"token_hash",
);

let currentState: OnboardingState = "LOADING";
let userEmail = "";
let userId = "";
let isProcessing = false;
let isUnderstood = false;
let isTermsAccepted = false;
let errorMessage = "";
let complexityError = "";
let matchError = false;

let passwordValue = "";
let confirmValue = "";

function validatePasswordComplexity(password: string): string | null {
	if (password.length < 10)
		return "Password must be at least 10 characters long.";
	if (!/[A-Z]/.test(password))
		return "Password must contain an uppercase letter.";
	if (!/[a-z]/.test(password))
		return "Password must contain a lowercase letter.";
	if (!/[0-9]/.test(password)) return "Password must contain a number.";
	if (!/[^A-Za-z0-9]/.test(password))
		return "Password must contain a special character (e.g., !@#$%).";
	return null;
}

async function handleSetup(e: Event) {
	e.preventDefault();

	errorMessage = "";
	complexityError = "";

	if (!isUnderstood) {
		errorMessage = "You must confirm you understand the recovery risk.";
		updateUI();
		return;
	}

	if (!isTermsAccepted) {
		errorMessage = "You must accept the Terms of Use.";
		updateUI();
		return;
	}

	const password = passwordValue;
	const confirm = confirmValue;

	const complexity = validatePasswordComplexity(password);
	if (complexity) {
		complexityError = complexity;
		updateUI();
		return;
	}

	if (password !== confirm) {
		errorMessage = "Passwords do not match.";
		confirmValue = "";
		matchError = true;
		updateUI();
		return;
	}

	// Lock UI
	isProcessing = true;
	updateUI();

	// Yield to the browser's render thread so it can paint the "Securing Account..." UI
	await new Promise((resolve) => setTimeout(resolve, 50));

	try {
		// Resumes a partial setup with the same password, never replaces a vault holding saved data, and is safe to retry
		await setupAccount(supabase, userId, password);
		currentState = "SUCCESS";
	} catch (err: unknown) {
		console.error(err);
		if (
			err instanceof Error &&
			err.message === SETUP_ALREADY_COMPLETE_MESSAGE
		) {
			// e.g. finished in another tab
			currentState = "ALREADY_SETUP";
		} else {
			errorMessage =
				err instanceof Error ? err.message : "An unexpected error occurred.";
		}
	} finally {
		isProcessing = false;
		updateUI();
	}
}

const checkIcon = html`<svg class="status-icon success-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10.5" /><path d="M7.5 12.5l3 3 6-6.5" /></svg>`;
const errorIcon = html`<svg class="status-icon error-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10.5" /><path d="M8.5 8.5l7 7M15.5 8.5l-7 7" /></svg>`;

const loadingTemplate = () => html`
  <div class="signup-container">
    <div class="signup-card loading-state" role="status">
      <div class="spinner" aria-hidden="true"></div>
      <p>Verifying your invite link…</p>
    </div>
  </div>
`;

const confirmTemplate = () => html`
  <div class="signup-container">
    <div class="signup-card center-text">
      <h3>Welcome to allergyguide.ca</h3>
      <p>Continue to confirm your email and set your password.</p>
      ${
				errorMessage
					? html`<div class="error-message" role="alert">${errorMessage}</div>`
					: nothing
			}
      <div class="signup-actions">
        <button
          type="button"
          id="btn-continue"
          class="core-btn core-btn-primary"
          ?disabled=${isProcessing}
          @click=${handleConfirm}
        >
          ${isProcessing ? "Verifying…" : "Continue"}
        </button>
      </div>
    </div>
  </div>
`;

const errorTemplate = () => html`
  <div class="signup-container">
    <div class="signup-card center-text">
      ${errorIcon}
      <h3>Invalid link</h3>
      <p>${errorMessage || "This invite link is invalid or has expired."}</p>
      <div class="signup-actions">
        <a href="/" class="core-btn core-btn-secondary">Go to homepage</a>
      </div>
    </div>
  </div>
`;

const alreadySetupTemplate = () => html`
  <div class="signup-container">
    <div class="signup-card center-text">
      ${checkIcon}
      <h3>Setup complete</h3>
      <p>You have already set up your password and secured your account.</p>
      <div class="signup-actions">
        <a href="/" class="core-btn core-btn-primary">Go to homepage</a>
      </div>
    </div>
  </div>
`;

const setupTemplate = () => html`
  <div class="signup-container">
    <div class="signup-card">
      <div class="signup-header">
        <h3>Set your password</h3>
        <p class="user-identity">Email: <strong>${userEmail}</strong></p>
      </div>

      <div class="warning-box" role="note" aria-labelledby="signup-warning-title">
        <p class="warning-title" id="signup-warning-title">Your password can't be reset</p>
        <p>Your password encrypts your custom data (i.e. foods and protocols you've created), and we store no copies of your password.</p>
        <p><strong>If you lose this password, your data is gone forever: we have no way to recover it.</strong></p>
      </div>

      <form class="signup-form" @submit=${handleSetup}>
        <div class="form-group">
          <label for="input-password">Password</label>
          <input 
            type="password" 
            id="input-password" 
            class="core-input" 
            .value=${passwordValue}
            @input=${(e: Event) => {
							passwordValue = (e.target as HTMLInputElement).value;
							if (passwordValue.length === 0) {
								complexityError = ""; // Don't yell at them if it's empty
							} else {
								complexityError =
									validatePasswordComplexity(passwordValue) || "";
							}
							matchError =
								confirmValue.length > 0 && passwordValue !== confirmValue;
							errorMessage = ""; // Clear generic errors on type
							updateUI();
						}}
            ?disabled=${isProcessing} 
            required
            autocomplete="new-password"
            aria-invalid=${complexityError ? "true" : "false"}
            aria-describedby="password-error"
          >
          ${
						complexityError
							? html`<div class="inline-error" id="password-error">${complexityError}</div>`
							: nothing
					}
        </div>
        <div class="form-group">
          <label for="input-confirm">Confirm password</label>
          <input 
            type="password" 
            id="input-confirm" 
            .value=${confirmValue}
            @input=${(e: Event) => {
							confirmValue = (e.target as HTMLInputElement).value;
							matchError =
								confirmValue.length > 0 && passwordValue !== confirmValue;
							errorMessage = ""; // Clear generic errors on type
							updateUI();
						}}
            class="core-input" 
            ?disabled=${isProcessing} 
            required
            autocomplete="new-password"
            aria-invalid=${matchError ? "true" : "false"}
            aria-describedby="confirm-error"
          >
          ${
						matchError && confirmValue.length > 0
							? html`<div class="inline-error" id="confirm-error">Passwords do not match.</div>`
							: nothing
					}
        </div>

        <div class="checkbox-group">
          <label class="checkbox-row">
            <input 
              type="checkbox" 
              id="check-understand" 
              ?disabled=${isProcessing}
              .checked=${isUnderstood}
              @change=${(e: Event) => {
								isUnderstood = (e.target as HTMLInputElement).checked;
								updateUI();
							}}
            >
            <span>I understand that my data cannot be recovered if I lose this password.</span>
          </label>
          <label class="checkbox-row">
            <input 
              type="checkbox" 
              id="check-terms" 
              ?disabled=${isProcessing}
              .checked=${isTermsAccepted}
              @change=${(e: Event) => {
								isTermsAccepted = (e.target as HTMLInputElement).checked;
								updateUI();
							}}
            >
            <span>I acknowledge the Medical Disclaimer and agree to the <a href="/termsofuse" target="_blank" rel="noopener noreferrer">Terms of Use</a>.</span>
          </label>
        </div>

        ${
					errorMessage
						? html`<div class="error-message" role="alert">${errorMessage}</div>`
						: nothing
				}

        <div class="signup-actions">
          <button 
            type="submit" 
            id="btn-submit" 
            class="core-btn core-btn-primary full-width"
            ?disabled=${isProcessing || !isUnderstood || !isTermsAccepted || Boolean(complexityError) || matchError || !passwordValue}
          >
            ${isProcessing ? "Securing account…" : "Set password and secure account"}
          </button>
        </div>
      </form>
    </div>
  </div>
`;

const successTemplate = () => html`
  <div class="signup-container">
    <div class="signup-card center-text">
      ${checkIcon}
      <h3>Account created</h3>
      <p>Your password has been set.</p>
      <div class="signup-actions">
        <a href="/" class="core-btn core-btn-primary">Go to homepage</a>
      </div>
    </div>
  </div>
`;

function updateUI() {
	if (!mountNode) return;

	let content: TemplateResult | typeof nothing = nothing;
	switch (currentState) {
		case "LOADING":
			content = loadingTemplate();
			break;
		case "CONFIRM":
			content = confirmTemplate();
			break;
		case "ALREADY_SETUP":
			content = alreadySetupTemplate();
			break;
		case "SETUP":
			content = setupTemplate();
			break;
		case "ERROR":
			content = errorTemplate();
			break;
		case "SUCCESS":
			content = successTemplate();
			break;
	}

	render(content, mountNode);
}

async function processSession(session: Session) {
	// If we're already setup or success, don't re-check
	if (currentState === "ALREADY_SETUP" || currentState === "SUCCESS") return;

	userEmail = session.user.email || "Unknown";
	userId = session.user.id;

	try {
		// Check if user is already set up in the database
		const { data: userData } = await supabase
			.from("authorized_users")
			.select("setup_complete")
			.eq("id", session.user.id)
			.maybeSingle();

		if (userData?.setup_complete) {
			currentState = "ALREADY_SETUP";
		} else {
			currentState = "SETUP";
		}
	} catch (err) {
		console.error("Initialization error:", err);
		currentState = "SETUP";
	} finally {
		updateUI();
	}
}

async function handleConfirm() {
	if (!inviteTokenHash || isProcessing) return;
	errorMessage = "";
	isProcessing = true;
	updateUI();

	const { error } = await supabase.auth.verifyOtp({
		token_hash: inviteTokenHash,
		type: "invite",
	});
	isProcessing = false;

	if (isAuthRetryableFetchError(error)) {
		// The token may be unspent, so let them try again
		errorMessage =
			"Could not reach the server. Check your connection and try again.";
		updateUI();
		return;
	}

	// The token is spent: drop it so a refresh resumes from the session
	window.history.replaceState(null, "", window.location.pathname);

	if (error) {
		currentState = "ERROR";
		errorMessage =
			"This invite link has expired or was already used. Please ask for a new one.";
		updateUI();
		return;
	}
	await resumeFromSession();
}

export async function initializeInviteReceiver() {
	if (inviteTokenHash) {
		currentState = "CONFIRM";
		updateUI();
		return;
	}
	await resumeFromSession();
}

async function resumeFromSession() {
	currentState = "LOADING";
	updateUI();

	// 1. Actively grab the session (Handles both fresh URL hashes AND Refreshes)
	const {
		data: { session },
		error,
	} = await supabase.auth.getSession();

	if (error || !session) {
		currentState = "ERROR";
		errorMessage = "We could not verify your link. It may have expired.";
		updateUI();
	} else {
		await processSession(session);
	}

	supabase.auth.onAuthStateChange(async (_event, session) => {
		// Ignore background events if we are actively processing the setup
		if (isProcessing) return;

		if (!session) {
			currentState = "ERROR";
			errorMessage =
				"We could not verify your invite link. It may have expired.";
			updateUI();
			return;
		}

		await processSession(session);
	});
}

// Global initialization
initializeInviteReceiver();
