import { html, nothing, type TemplateResult } from "lit-html";
import QRCode from "qrcode";
import type { HandoutSection } from "./schema";

export const PAGE_2_TITLE = "Asthma overview";
export const COLUMNS = [1, 2, 3] as const;

/** The dark squares of a QR code, as [column, row] */
export function qrSquares(url: string) {
	const { size, data } = QRCode.create(url).modules;
	const squares: [number, number][] = [];
	for (const [i, dark] of data.entries())
		if (dark) squares.push([i % size, Math.floor(i / size)]);
	return { size, squares };
}

const qrImage = (url: string) => {
	const { size, squares } = qrSquares(url);
	return html`<svg class="at-qr" viewBox="0 0 ${size} ${size}" role="img" aria-label="QR code for ${url}" shape-rendering="crispEdges">
		<path d=${squares.map(([x, y]) => `M${x} ${y}h1v1h-1z`).join("")}></path>
	</svg>`;
};

/** Page 2 in the on-screen preview. `pdf.ts` draws the printed one. */
export const page2Template = (
	sections: HandoutSection[],
): TemplateResult => html`<div class="at-sheet">
	<p class="at-sheet-title">${PAGE_2_TITLE}</p>
	<div class="at-page2">
		${COLUMNS.map(
			(c) => html`<div>
				${sections
					.filter((s) => s.column === c)
					.map(
						(s) => html`<h3>${s.title}</h3>
							<ul class=${s.checklist ? "at-checklist" : ""}>
								${s.points.map((p) => html`<li>${p}</li>`)}
							</ul>
							${s.qr ? qrImage(s.qr) : nothing}`,
					)}
			</div>`,
		)}
	</div>
</div>`;
