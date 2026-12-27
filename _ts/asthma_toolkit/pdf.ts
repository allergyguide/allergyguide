import type { jsPDF } from "jspdf";
import { COLUMNS, PAGE_2_TITLE, qrSquares } from "./handout";
import type { PlanView, Zone } from "./plan";
import type { HandoutSection } from "./schema";

const MARGIN = 32;
const GAP = 12;
const PAD = 9;
const CELL = 4;
/** Space above and below the text in a table row */
const ROW = 7;
const LINE = 1.22;
const FOOTER_SPACE = 16;

type Rgb = [number, number, number];
/** Red has no medication table, so it gives up page width (`share`) and prints larger (`extra` pt) */
const STYLES: {
	key: Exclude<keyof PlanView, "labels">;
	fill: Rgb;
	ink: Rgb;
	share: number;
	extra: number;
}[] = [
	{
		key: "green",
		fill: [30, 110, 60],
		ink: [255, 255, 255],
		share: 0.36,
		extra: 0,
	},
	{
		key: "yellow",
		fill: [250, 204, 60],
		ink: [0, 0, 0],
		share: 0.36,
		extra: 0,
	},
	{
		key: "red",
		fill: [176, 28, 28],
		ink: [255, 255, 255],
		share: 0.28,
		extra: 1.5,
	},
];

const REPLACEMENTS: Record<string, string> = {
	"≥": ">=",
	"≤": "<=",
	"–": "-",
	"—": "-",
	"‘": "'",
	"’": "'",
	"“": '"',
	"”": '"',
	"•": "-",
	"…": "...",
};

/** The built-in PDF fonts only cover Latin-1, and one other character garbles its whole line, so refuse it instead. */
export function printable(text: string): string {
	const out = text.replace(/[≥≤–—‘’“”•…]/g, (c) => REPLACEMENTS[c]);
	const bad = out.match(/[^\n\u0020-\u00ff]/u);
	if (bad) throw new Error(`The PDF can't print the character "${bad[0]}".`);
	return out;
}

/** Draws one zone and returns the y position where its text ends. */
function drawZone(
	doc: jsPDF,
	zone: Zone,
	labels: PlanView["labels"],
	{ fill, ink }: { fill: Rgb; ink: Rgb },
	x: number,
	top: number,
	width: number,
	size: number,
): number {
	const inner = width - PAD * 2;
	let y = top;

	/** Writes wrapped text from `from` down, and returns the y position below it */
	const text = (
		s: string,
		{ style = "normal", at = x + PAD, w = inner, from = y, pt = size } = {},
	) => {
		doc.setFont("helvetica", style);
		doc.setFontSize(pt);
		const wrapped: string[] = doc.splitTextToSize(printable(s), w);
		const line = pt * LINE;
		wrapped.forEach((l, i) => {
			doc.text(l, at, from + line * (i + 0.8));
		});
		return from + line * wrapped.length;
	};
	const bullets = (items: string[]) => {
		for (const item of items) {
			doc.circle(x + PAD + 2, y + size * LINE * 0.52, 1.3, "F");
			y = text(item, { at: x + PAD + 9, w: inner - 9 }) + 2;
		}
	};
	const steps = (items: string[]) => {
		const indent = size * 1.5;
		for (const [i, item] of items.entries()) {
			text(`${i + 1}.`, { style: "bold" });
			y = text(item, { at: x + PAD + indent, w: inner - indent }) + 4;
		}
	};
	const table = (groups: Zone["groups"]) => {
		const left = x + PAD - 3;
		const total = inner + 6;
		const edges = [0, 0.36, 0.6, 1].map((f) => left + total * f);
		doc.setDrawColor(90);
		const box = (from: number, columns: boolean) => {
			doc.rect(left, from, total, y - from);
			if (columns)
				for (const edge of edges.slice(1, -1)) doc.line(edge, from, edge, y);
		};
		const cell = (col: number) => ({
			at: edges[col] + CELL,
			w: edges[col + 1] - edges[col] - CELL * 2,
		});

		let from = y;
		for (const [i, h] of ["Medication", "How much", "When"].entries())
			y = Math.max(
				y,
				text(h, { style: "bold", ...cell(i), from: from + 4 }) + 4,
			);
		box(from, true);

		for (const group of groups) {
			from = y;
			const title = { style: "bold", at: left + CELL, w: total - CELL * 2 };
			// Shaded, so the two kinds of inhaler stay apart in black and white too
			const lines = doc
				.setFont("helvetica", "bold")
				.setFontSize(size)
				.splitTextToSize(group.title, title.w).length;
			y = from + lines * size * LINE + 7;
			doc.setFillColor(225, 225, 225);
			doc.rect(left, from, total, y - from, "F");
			doc.setFillColor(0, 0, 0);
			text(group.title, { ...title, from: from + 3.5 });
			box(from, false);

			for (const row of group.rows) {
				from = y;
				const start = from + ROW;
				let end = text(row.name, { style: "bold", ...cell(0), from: start });
				if (row.generic)
					end = text(row.generic, {
						style: "italic",
						pt: Math.max(size - 2, 7),
						...cell(0),
						from: end,
					});
				if (row.spacer) end = text(labels.spacer, { ...cell(0), from: end });
				y =
					Math.max(
						end,
						text(row.howMuch, { ...cell(1), from: start }),
						text(row.when, { ...cell(2), from: start }),
					) + ROW;
				box(from, true);
			}
		}
	};
	const heading = (s: string) => {
		y = text(s, { style: "bold", from: y + 6 });
		doc.setDrawColor(0);
		doc.line(x + PAD, y, x + PAD + doc.getTextWidth(s), y);
		y += 4;
	};

	doc.setFillColor(...fill);
	doc.rect(x, top, width, 40, "F");
	doc.setTextColor(...ink);
	doc.setFont("helvetica", "bold");
	doc.setFontSize(15);
	doc.text(zone.title, x + PAD, top + 18);
	doc.setFontSize(10);
	doc.text(zone.subtitle, x + PAD, top + 32);

	doc.setTextColor(0);
	doc.setFillColor(0, 0, 0);
	doc.setFontSize(size);
	y = top + 44;
	heading(labels.feel);
	bullets(zone.symptoms);

	if (zone.groups.length) {
		heading(labels.take);
		table(zone.groups);
	}

	const instructions = zone.instructions.split("\n").filter((l) => l.trim());
	if (instructions.length) {
		heading(labels.do);
		if (zone.after) steps(instructions);
		else bullets(instructions);
	}
	if (zone.after) y = text(zone.after, { style: "bold", from: y + 6 });
	return y;
}

const QR_SIZE = 96;

/** General information, the same for every plan */
function drawPage2(doc: jsPDF, sections: HandoutSection[], bottom: number) {
	const size = 10.5;
	const line = size * LINE;
	const gap = 24;
	const width =
		(doc.internal.pageSize.getWidth() - MARGIN * 2 - gap * 2) / COLUMNS.length;
	doc.setTextColor(0);
	doc.setFillColor(0, 0, 0);
	doc.setDrawColor(0);
	doc.setLineWidth(0.7);
	doc.setFont("helvetica", "bold");
	doc.setFontSize(18);
	doc.text(PAGE_2_TITLE, MARGIN, MARGIN + 14);

	for (const column of COLUMNS) {
		const x = MARGIN + (column - 1) * (width + gap);
		let y = MARGIN + 34;
		for (const section of sections.filter((s) => s.column === column)) {
			doc.setFont("helvetica", "bold");
			doc.setFontSize(12.5);
			doc.text(printable(section.title), x, y + 11);
			doc.line(x, y + 16, x + width, y + 16);
			y += 23;
			doc.setFont("helvetica", "normal");
			doc.setFontSize(size);
			const indent = section.checklist ? 15 : 9;
			for (const point of section.points) {
				if (section.checklist) doc.rect(x, y + 2, 8, 8);
				else doc.circle(x + 2, y + line * 0.52, 1.3, "F");
				const lines: string[] = doc.splitTextToSize(
					printable(point),
					width - indent,
				);
				for (const [i, l] of lines.entries())
					doc.text(l, x + indent, y + line * (i + 0.8));
				y += line * lines.length + 4;
			}
			if (section.qr) {
				const { size: across, squares } = qrSquares(section.qr);
				const unit = QR_SIZE / across;
				for (const [cx, cy] of squares)
					doc.rect(x + indent + cx * unit, y + 6 + cy * unit, unit, unit, "F");
				doc.link(x + indent, y + 6, QR_SIZE, QR_SIZE, { url: section.qr });
				y += QR_SIZE + 10;
			}
			y += 14;
		}
		if (y - 14 > bottom)
			throw new Error(`Column ${column} of handout page 2 doesn't fit.`);
	}
}

/**
 * One landscape letter page: a blank name line, then the three zones side by side.
 * Shrinks the text until the longest zone fits, and throws rather than cutting instructions off.
 */
export function buildPdf(
	JsPdfClass: typeof jsPDF,
	view: PlanView,
	page2: HandoutSection[],
	{ date, footer }: { date: string; footer: string },
): jsPDF {
	for (let size = 9.5; size >= 8; size -= 0.5) {
		const doc = new JsPdfClass({
			unit: "pt",
			format: "letter",
			orientation: "landscape",
		});
		const pageW = doc.internal.pageSize.getWidth();
		const pageH = doc.internal.pageSize.getHeight();
		const bottom = pageH - MARGIN - FOOTER_SPACE;
		const usable = pageW - MARGIN * 2 - GAP * 2;

		doc.setFont("helvetica", "bold");
		doc.setFontSize(18);
		doc.text(view.labels.title, MARGIN, MARGIN + 14);
		const nameX = Math.max(
			270,
			MARGIN + doc.getTextWidth(view.labels.title) + 14,
		);
		doc.setFont("helvetica", "normal");
		doc.setFontSize(11);
		doc.text("Name:", nameX, MARGIN + 14);
		doc.line(nameX + 36, MARGIN + 16, 480, MARGIN + 16);
		doc.text(`Date: ${date}`, 492, MARGIN + 14);
		doc.text("Clinic phone:", 590, MARGIN + 14);
		doc.line(660, MARGIN + 16, pageW - MARGIN, MARGIN + 16);

		const top = MARGIN + 30;
		let x = MARGIN;
		const ends = STYLES.map((style) => {
			const width = usable * style.share;
			const end = drawZone(
				doc,
				view[style.key],
				view.labels,
				style,
				x,
				top,
				width,
				size + style.extra,
			);
			doc.setDrawColor(...style.fill);
			doc.setLineWidth(1.5);
			doc.rect(x, top, width, bottom - top);
			doc.setLineWidth(0.5);
			x += width + GAP;
			return end;
		});
		if (Math.max(...ends) > bottom - 4) continue;

		const drawFooter = () => {
			doc.setFont("helvetica", "normal");
			doc.setFontSize(8);
			doc.setTextColor(90);
			doc.text(printable(footer), MARGIN, pageH - MARGIN);
		};
		drawFooter();
		doc.addPage();
		drawPage2(doc, page2, bottom);
		drawFooter();
		return doc;
	}
	throw new Error(
		"The plan doesn't fit on one page. Shorten the instructions or remove an inhaler.",
	);
}
