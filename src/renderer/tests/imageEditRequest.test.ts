import { describe, expect, it } from 'vitest';
import {
  augmentImageOperations,
  imageOperationsIncludeShape,
  parseImageEditExpectation,
} from '../lib/atlasRuntime/imageEditRequest';

describe('image edit expectation — the operator’s own words', () => {
  it('reads the live red-frame request: shape, colour, 40 px inset and text', () => {
    const expectation = parseImageEditExpectation(
      'Merktu myndina „Ljósmynd.png“ með rauðum ramma 40 pixlum innan við jaðar hennar og textanum „ATH“ efst í vinstra horni. Vistaðu merktu myndina í verkefninu.'
    );
    expect(expectation.matched).toBe(true);
    expect(expectation.shapes).toEqual(expect.arrayContaining(['rect', 'text']));
    expect(expectation.colors).toContain('#C00000');
    expect(expectation.colorFamilies).toContain('red');
    expect(expectation.frameInset).toBe(40);
    expect(expectation.noText).toBe(false);
    expect(expectation.textRequested).toBe(true);
    expect(expectation.explicitText).toBe('ATH');
  });

  it('reads the explicit no-text request and does not invent text', () => {
    const expectation = parseImageEditExpectation(
      'Merktu myndina „Ljósmynd.png“ með rauðum ramma 40 pixlum innan við jaðar hennar. Ekki setja texta. Vistaðu merktu myndina í verkefninu.'
    );
    expect(expectation.shapes).toContain('rect');
    expect(expectation.noText).toBe(true);
    expect(expectation.textRequested).toBe(false);
    expect(expectation.textRequested).not.toBe(true);
  });

  it('does not turn a question or a no-edit description into an expectation', () => {
    expect(parseImageEditExpectation('Hvað sýnir myndin?').matched).toBe(false);
    expect(parseImageEditExpectation('Þetta er rauð mynd.').matched).toBe(false);
  });

  it('adds a fully specified frame the model omitted, and never duplicates one', () => {
    const expectation = parseImageEditExpectation(
      'Merktu myndina með rauðum ramma 40 pixlum innan við jaðar hennar.'
    );
    const textOnly = augmentImageOperations([{ kind: 'text', x: 1, y: 1, text: 'ATH' }], expectation);
    expect(textOnly.augmented).toBe(true);
    expect(textOnly.operations).toHaveLength(2);
    expect(textOnly.operations[1]).toMatchObject({ kind: 'frame', inset: 40, color: '#C00000' });
    const already = augmentImageOperations([{ kind: 'frame', inset: 40, color: '#C00000' }], expectation);
    expect(already.augmented).toBe(false);
    expect(already.operations).toHaveLength(1);
    expect(imageOperationsIncludeShape(already.operations, 'rect')).toBe(true);
  });
});
