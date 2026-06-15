/**
 * Browser-side Document Generator
 *
 * Generates real PDF, DOCX, and XLSX files in the browser for download.
 * Uses jsPDF for PDFs, docx library for Word documents, and xlsx for Excel.
 */

import { jsPDF } from 'jspdf';
import { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType, AlignmentType } from 'docx';
import * as XLSX from 'xlsx';

/**
 * Convert markdown-style content to structured elements for document generation
 */
function parseMarkdownContent(content: string): Array<{
  type: 'h1' | 'h2' | 'h3' | 'paragraph' | 'bullet' | 'table';
  text?: string;
  rows?: string[][];
}> {
  const elements: Array<{
    type: 'h1' | 'h2' | 'h3' | 'paragraph' | 'bullet' | 'table';
    text?: string;
    rows?: string[][];
  }> = [];

  const lines = content.split('\n');
  let inTable = false;
  let tableRows: string[][] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();

    // Skip empty lines
    if (!line) {
      if (inTable && tableRows.length > 0) {
        // End of table
        const validRows = tableRows.filter(row => !row.every(cell => /^-+$/.test(cell)));
        if (validRows.length > 0) {
          elements.push({ type: 'table', rows: validRows });
        }
        tableRows = [];
        inTable = false;
      }
      continue;
    }

    // Table row
    if (line.startsWith('|') && line.endsWith('|')) {
      inTable = true;
      const cells = line.slice(1, -1).split('|').map(c => c.trim().replace(/\*\*/g, ''));
      tableRows.push(cells);
      continue;
    }

    // If we were in a table and hit a non-table line, flush the table
    if (inTable && tableRows.length > 0) {
      const validRows = tableRows.filter(row => !row.every(cell => /^-+$/.test(cell)));
      if (validRows.length > 0) {
        elements.push({ type: 'table', rows: validRows });
      }
      tableRows = [];
      inTable = false;
    }

    // Headers (strip markdown)
    if (line.startsWith('### ')) {
      elements.push({ type: 'h3', text: line.replace('### ', '').replace(/\*\*/g, '') });
    } else if (line.startsWith('## ')) {
      elements.push({ type: 'h2', text: line.replace('## ', '').replace(/\*\*/g, '') });
    } else if (line.startsWith('# ')) {
      elements.push({ type: 'h1', text: line.replace('# ', '').replace(/\*\*/g, '') });
    }
    // Bullet points (strip markdown)
    else if (line.startsWith('- ') || line.startsWith('* ')) {
      elements.push({ type: 'bullet', text: line.substring(2).replace(/\*\*/g, '') });
    }
    // Regular paragraph (strip markdown)
    else {
      elements.push({ type: 'paragraph', text: line.replace(/\*\*/g, '') });
    }
  }

  // Handle trailing table
  if (inTable && tableRows.length > 0) {
    const validRows = tableRows.filter(row => !row.every(cell => /^-+$/.test(cell)));
    if (validRows.length > 0) {
      elements.push({ type: 'table', rows: validRows });
    }
  }

  return elements;
}

/**
 * Generate a real PDF file and trigger download
 */
export async function generatePdfInBrowser(title: string, content: string): Promise<{ success: boolean; filename: string }> {
  const doc = new jsPDF();
  let y = 20;
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 20;
  const maxWidth = pageWidth - margin * 2;

  // Title
  doc.setFontSize(20);
  doc.setFont('helvetica', 'bold');
  const titleLines = doc.splitTextToSize(title, maxWidth);
  doc.text(titleLines, pageWidth / 2, y, { align: 'center' });
  y += titleLines.length * 10 + 10;

  // Timestamp
  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(128, 128, 128);
  doc.text(`Generated: ${new Date().toLocaleString()}`, pageWidth / 2, y, { align: 'center' });
  doc.setTextColor(0, 0, 0);
  y += 15;

  // Parse and render content
  const elements = parseMarkdownContent(content);

  for (const element of elements) {
    // Check if we need a new page
    if (y > 270) {
      doc.addPage();
      y = 20;
    }

    switch (element.type) {
      case 'h1':
        doc.setFontSize(18);
        doc.setFont('helvetica', 'bold');
        doc.text(element.text || '', margin, y);
        y += 12;
        break;

      case 'h2':
        doc.setFontSize(15);
        doc.setFont('helvetica', 'bold');
        doc.text(element.text || '', margin, y);
        y += 10;
        break;

      case 'h3':
        doc.setFontSize(12);
        doc.setFont('helvetica', 'bold');
        doc.text(element.text || '', margin, y);
        y += 8;
        break;

      case 'bullet': {
        doc.setFontSize(11);
        doc.setFont('helvetica', 'normal');
        const bulletText = doc.splitTextToSize(`• ${element.text}`, maxWidth - 5);
        doc.text(bulletText, margin + 5, y);
        y += bulletText.length * 6;
        break;
      }

      case 'paragraph': {
        doc.setFontSize(11);
        doc.setFont('helvetica', 'normal');
        const paraText = doc.splitTextToSize(element.text || '', maxWidth);
        doc.text(paraText, margin, y);
        y += paraText.length * 6;
        break;
      }

      case 'table':
        if (element.rows && element.rows.length > 0) {
          const rows = element.rows;
          const colCount = rows[0].length;
          const colWidth = maxWidth / colCount;
          
          // Calculate max row height needed for wrapping
          const getRowHeight = (row: string[]) => {
            let maxLines = 1;
            row.forEach(cell => {
              const lines = doc.splitTextToSize(cell, colWidth - 4).length;
              if (lines > maxLines) maxLines = lines;
            });
            return maxLines * 5 + 4; // 5 units per line + padding
          };

          for (let rowIdx = 0; rowIdx < rows.length; rowIdx++) {
            const row = rows[rowIdx];
            const isHeader = rowIdx === 0;
            const h = getRowHeight(row);

            if (y + h > 280) {
              doc.addPage();
              y = 20;
            }

            doc.setFontSize(isHeader ? 10 : 9);
            doc.setFont('helvetica', isHeader ? 'bold' : 'normal');

            // Header shading
            if (isHeader) {
              doc.setFillColor(240, 240, 240);
              doc.rect(margin, y, maxWidth, h, 'F');
            }

            // Draw cell borders and text
            for (let colIdx = 0; colIdx < row.length; colIdx++) {
              const x = margin + colIdx * colWidth;
              doc.setDrawColor(200, 200, 200);
              doc.rect(x, y, colWidth, h);

              const cellText = doc.splitTextToSize(row[colIdx], colWidth - 4);
              doc.text(cellText, x + 2, y + 5);
            }
            y += h;
          }
          y += 5;
        }
        break;
    }

    // Add small spacing between elements
    y += 2;
  }

  // Generate filename and trigger download
  const filename = `${title.replace(/[^a-z0-9]/gi, '_')}_${Date.now()}.pdf`;
  doc.save(filename);

  return { success: true, filename };
}

/**
 * Generate a real DOCX file and trigger download
 */
export async function generateDocxInBrowser(title: string, content: string): Promise<{ success: boolean; filename: string }> {
  const elements = parseMarkdownContent(content);
  const children: (Paragraph | Table)[] = [];

  // Title
  children.push(new Paragraph({
    text: title,
    heading: HeadingLevel.HEADING_1,
    alignment: AlignmentType.CENTER,
    spacing: { after: 200 },
  }));

  // Timestamp
  children.push(new Paragraph({
    children: [new TextRun({ text: `Generated: ${new Date().toLocaleString()}`, italics: true, color: '888888' })],
    alignment: AlignmentType.CENTER,
    spacing: { after: 400 },
  }));

  // Content
  for (const element of elements) {
    switch (element.type) {
      case 'h1':
        children.push(new Paragraph({
          text: element.text,
          heading: HeadingLevel.HEADING_1,
          spacing: { before: 200, after: 100 },
        }));
        break;

      case 'h2':
        children.push(new Paragraph({
          text: element.text,
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 200, after: 100 },
        }));
        break;

      case 'h3':
        children.push(new Paragraph({
          text: element.text,
          heading: HeadingLevel.HEADING_3,
          spacing: { before: 150, after: 75 },
        }));
        break;

      case 'bullet':
        children.push(new Paragraph({
          text: element.text,
          bullet: { level: 0 },
        }));
        break;

      case 'paragraph':
        children.push(new Paragraph({
          text: element.text,
          spacing: { after: 120 },
        }));
        break;

      case 'table':
        if (element.rows && element.rows.length > 0) {
          children.push(new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: element.rows.map((row, rowIndex) =>
              new TableRow({
                children: row.map(cellText =>
                  new TableCell({
                    children: [new Paragraph({
                      children: [new TextRun({
                        text: cellText,
                        bold: rowIndex === 0,
                      })],
                    })],
                  })
                ),
              })
            ),
          }));
        }
        break;
    }
  }

  const doc = new Document({
    sections: [{
      properties: {},
      children,
    }],
  });

  // Generate and download
  const buffer = await Packer.toBlob(doc);
  const filename = `${title.replace(/[^a-z0-9]/gi, '_')}_${Date.now()}.docx`;

  // Create download link
  const url = URL.createObjectURL(buffer);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  URL.revokeObjectURL(url);
  document.body.removeChild(a);

  return { success: true, filename };
}

/**
 * Generate a real XLSX file and trigger download
 */
export async function generateXlsxInBrowser(title: string, content: string): Promise<{ success: boolean; filename: string }> {
  const elements = parseMarkdownContent(content);
  const rows: string[][] = [];

  // Title row
  rows.push([title]);
  rows.push([`Generated: ${new Date().toLocaleString()}`]);
  rows.push([]); // Empty row

  // Content
  for (const element of elements) {
    switch (element.type) {
      case 'h1':
      case 'h2':
      case 'h3':
        rows.push([element.text || '']);
        break;

      case 'bullet':
        rows.push([`• ${element.text}`]);
        break;

      case 'paragraph':
        rows.push([element.text || '']);
        break;

      case 'table':
        if (element.rows) {
          for (const row of element.rows) {
            rows.push(row);
          }
          rows.push([]); // Empty row after table
        }
        break;
    }
  }

  // Create workbook and worksheet
  const worksheet = XLSX.utils.aoa_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Report');

  // Generate and download
  const filename = `${title.replace(/[^a-z0-9]/gi, '_')}_${Date.now()}.xlsx`;
  XLSX.writeFile(workbook, filename);

  return { success: true, filename };
}

/**
 * Main export function - generates document in specified format
 */
export async function generateDocumentInBrowser(
  title: string,
  content: string,
  format: 'pdf' | 'docx' | 'xlsx'
): Promise<{ success: boolean; filename: string; error?: string }> {
  try {
    console.log(`[BrowserDocGenerator] Generating ${format.toUpperCase()}: "${title}" (${content.length} chars)`);

    switch (format.toLowerCase()) {
      case 'pdf':
        return await generatePdfInBrowser(title, content);
      case 'docx':
        return await generateDocxInBrowser(title, content);
      case 'xlsx':
        return await generateXlsxInBrowser(title, content);
      default:
        throw new Error(`Unsupported format: ${format}`);
    }
  } catch (error) {
    console.error('[BrowserDocGenerator] Generation failed:', error);
    return {
      success: false,
      filename: '',
      error: error instanceof Error ? error.message : String(error),
    };
  }
}



