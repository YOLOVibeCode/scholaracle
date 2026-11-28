import { parentSquarePortalBase } from './parent-square-recipe';

describe('parentSquarePortalBase', () => {
  it('keeps the origin so dashboard and feed paths resolve', () => {
    expect(parentSquarePortalBase('https://www.parentsquare.com/schools/10/feeds')).toBe(
      'https://www.parentsquare.com'
    );
    expect(parentSquarePortalBase('https://www.parentsquare.com/')).toBe(
      'https://www.parentsquare.com'
    );
  });
});
