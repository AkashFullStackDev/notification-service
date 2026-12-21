export interface EmailTemplate {
  subject: string;
  html: string;
  text: string;
}

export interface TemplateInput {
  recipientName: string;
  title: string;
  message: string;
  details?: Array<[string, string]>;
  itemRows?: Array<[string, string, string, string]>;
  cta?: { label: string; url: string };
  preheader?: string;
}

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    };
    return entities[character];
  });

export const renderEmailTemplate = (input: TemplateInput): EmailTemplate => {
  const name = escapeHtml(input.recipientName || "there");
  const details = (input.details ?? [])
    .map(
      ([label, value]) =>
        `<tr><td style="padding:8px 0;color:#64748b">${escapeHtml(label)}</td><td style="padding:8px 0;text-align:right;font-weight:600">${escapeHtml(value)}</td></tr>`
    )
    .join("");
  const itemRows = (input.itemRows ?? [])
    .map(
      ([product, quantity, unitPrice, total]) =>
        `<tr><td style="padding:10px 6px;border-bottom:1px solid #e2e8f0">${escapeHtml(product)}</td><td style="padding:10px 6px;text-align:center;border-bottom:1px solid #e2e8f0">${escapeHtml(quantity)}</td><td style="padding:10px 6px;text-align:right;border-bottom:1px solid #e2e8f0">${escapeHtml(unitPrice)}</td><td style="padding:10px 6px;text-align:right;border-bottom:1px solid #e2e8f0">${escapeHtml(total)}</td></tr>`
    )
    .join("");
  const button = input.cta
    ? `<p style="margin:28px 0"><a href="${escapeHtml(input.cta.url)}" style="background:#5b42f3;color:#fff;text-decoration:none;padding:13px 22px;border-radius:6px;display:inline-block;font-weight:700">${escapeHtml(input.cta.label)}</a></p>`
    : "";
  const table = itemRows
    ?     `<div style="overflow-x:auto;margin:22px 0"><table role="presentation" style="width:100%;border-collapse:collapse;font-size:14px"><thead><tr style="color:#64748b;text-align:left"><th style="padding:8px 6px">Item</th><th style="padding:8px 6px;text-align:center">Qty</th><th style="padding:8px 6px;text-align:right">Unit price</th><th style="padding:8px 6px;text-align:right">Item total</th></tr></thead><tbody>${itemRows}</tbody></table></div>`
    : "";
  const detailTable = details
    ? `<table role="presentation" style="width:100%;border-collapse:collapse;margin:18px 0">${details}</table>`
    : "";
  const text = [
    `QuantumCart - ${input.title}`,
    "",
    `Hi ${input.recipientName || "there"},`,
    input.message,
    ...(input.details ?? []).map(([label, value]) => `${label}: ${value}`),
    ...(input.itemRows ?? []).map(
      ([product, quantity, unitPrice, total]) =>
        `${product} - Qty ${quantity} - ${unitPrice} each - ${total}`
    ),
    ...(input.cta ? [`${input.cta.label}: ${input.cta.url}`] : []),
    "",
    "Need help? Reply to this email and our team will be happy to help."
  ].join("\n");

  return {
    subject: `QuantumCart | ${input.title}`,
    text,
    html: `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(input.title)}</title>
  <style>
    @media screen and (max-width:640px) {
      .email-card { width:100% !important; }
      .email-content { padding:24px !important; }
      .email-brand { padding:20px 24px !important; }
    }
  </style>
</head>
<body style="margin:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#172033">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(input.preheader ?? input.message)}</div>
  <table role="presentation" style="width:100%;border-collapse:collapse;background:#f1f5f9">
    <tr><td align="center" style="padding:28px 12px">
      <table class="email-card" role="presentation" style="width:100%;max-width:640px;border-collapse:collapse;background:#fff;border-radius:12px;overflow:hidden">
        <tr><td class="email-brand" style="padding:24px 32px;background:#21145f;color:#fff">
          <div style="font-size:22px;font-weight:800;letter-spacing:.3px">QuantumCart</div>
          <div style="margin-top:5px;color:#c4bfff;font-size:12px">Thoughtful shopping, delivered.</div>
        </td></tr>
        <tr><td class="email-content" style="padding:32px">
          <h1 style="font-size:24px;line-height:1.3;margin:0 0 18px;color:#1e1b4b">${escapeHtml(input.title)}</h1>
          <p style="margin:0 0 14px">Hi ${name},</p>
          <p style="line-height:1.65;margin:0 0 14px">${escapeHtml(input.message)}</p>
          ${table}${detailTable}${button}
          <p style="font-size:13px;color:#475569;line-height:1.6;margin:24px 0 0">Need help? Reply to this email and our team will be happy to help.</p>
        </td></tr>
        <tr><td style="padding:18px 32px;background:#f8fafc;color:#64748b;font-size:12px">QuantumCart | Shop with confidence</td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`
  };
};
