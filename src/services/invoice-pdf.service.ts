export interface InvoiceItem {
  productName: string;
  sku?: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface InvoiceOrder {
  orderNumber: string;
  orderId?: string;
  createdAt?: string | Date;
  subtotal: number;
  discount: number;
  shippingCharges: number;
  total: number;
  paymentMethod: string;
  currency?: string;
  items: InvoiceItem[];
  deliveryAddress?: string | null;
  receiverName?: string | null;
}

const pdfText = (value: string): string =>
  value
    .replace(/[^\x20-\x7e]/g, "?")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");

const wrap = (value: string, width: number): string[] => {
  const words = value.split(/\s+/);
  const lines: string[] = [];
  let line = "";

  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (next.length > width && line) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
};

const money = (value: number, currency: string): string =>
  `${currency} ${Number(value).toFixed(2)}`;

const buildInvoiceLines = (order: InvoiceOrder): string[] => {
  const currency = order.currency || "INR";
  const createdAt = order.createdAt
    ? new Date(order.createdAt).toLocaleDateString("en-IN")
    : new Date().toLocaleDateString("en-IN");
  const lines = [
    "QUANTUMCART",
    "ORDER INVOICE",
    `Order: ${order.orderNumber}`,
    `Date: ${createdAt}`,
    ...(order.receiverName ? [`Ship to: ${order.receiverName}`] : []),
    ...(order.deliveryAddress
      ? wrap(`Address: ${order.deliveryAddress}`, 82)
      : []),
    "",
    "ITEM                                      QTY       UNIT PRICE       TOTAL",
    "--------------------------------------------------------------------------------"
  ];

  for (const item of order.items) {
    const itemLines = wrap(`${item.productName}${item.sku ? ` (${item.sku})` : ""}`, 38);
    lines.push(
      `${itemLines[0].padEnd(41)}${String(item.quantity).padStart(3)}  ${money(item.unitPrice, currency).padStart(14)}  ${money(item.lineTotal, currency).padStart(14)}`
    );
    for (const continuation of itemLines.slice(1)) {
      lines.push(continuation);
    }
  }

  lines.push(
    "",
    `Subtotal: ${money(order.subtotal, currency)}`,
    `Discount: ${money(order.discount, currency)}`,
    `Shipping: ${money(order.shippingCharges, currency)}`,
    `Grand total: ${money(order.total, currency)}`,
    `Payment method: ${order.paymentMethod || "Not available"}`,
    "",
    "Thank you for shopping with QuantumCart."
  );
  return lines;
};

const streamForPage = (lines: string[]): string => {
  const commands = ["BT", "/F1 10 Tf", "50 790 Td", "14 TL"];
  for (const line of lines) {
    commands.push(`(${pdfText(line)}) Tj`, "T*");
  }
  commands.push("ET");
  return commands.join("\n");
};

export const generateInvoicePdf = (order: InvoiceOrder): Buffer => {
  if (!order.orderNumber || !Array.isArray(order.items)) {
    throw new Error("Invoice requires an order number and item list");
  }

  const lines = buildInvoiceLines(order);
  const pages: string[][] = [];
  for (let index = 0; index < lines.length; index += 50) {
    pages.push(lines.slice(index, index + 50));
  }

  const objects: string[] = [];
  const pageIds = pages.map((_, index) => 4 + index * 2);
  const contentIds = pages.map((_, index) => 5 + index * 2);
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`;
  objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";

  pages.forEach((pageLines, index) => {
    const stream = streamForPage(pageLines);
    objects[pageIds[index]] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentIds[index]} 0 R >>`;
    objects[contentIds[index]] =
      `<< /Length ${Buffer.byteLength(stream, "ascii")} >>\nstream\n${stream}\nendstream`;
  });

  let document = "%PDF-1.4\n";
  const offsets = [0];
  for (let index = 1; index < objects.length; index += 1) {
    offsets[index] = Buffer.byteLength(document, "ascii");
    document += `${index} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(document, "ascii");
  document += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let index = 1; index < objects.length; index += 1) {
    document += `${String(offsets[index]).padStart(10, "0")} 00000 n \n`;
  }
  document += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(document, "ascii");
};
