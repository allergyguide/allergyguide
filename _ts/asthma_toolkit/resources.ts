import { html, nothing, type TemplateResult } from "lit-html";
import type { ResourceSection } from "./schema";

export const resourcesTemplate = (
	sections: ResourceSection[],
): TemplateResult => html`<div class="at-resources">
	${sections.map(
		(s) => html`<div class="at-resource-section">
			<h2>${s.title}</h2>
			${s.points.length ? html`<ul>${s.points.map((p) => html`<li>${p}</li>`)}</ul>` : nothing}
			${
				s.links.length
					? html`<ul class="at-links">
							${s.links.map(
								(l) => html`<li>
									<a href=${l.url} target="_blank" rel="noopener noreferrer">${l.title}</a>
									<p class="at-meta">${l.note}</p>
								</li>`,
							)}
						</ul>`
					: nothing
			}
		</div>`,
	)}
</div>`;
