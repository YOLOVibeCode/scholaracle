import { readFileSync } from 'fs';
import { join } from 'path';

const EAS_SUBMIT_ENV_VAR = '$GOOGLE_SERVICE_ACCOUNT_KEY_PATH';

type EasSubmitAndroid = {
  serviceAccountKeyPath: string;
  track?: string;
};

type EasSubmitProfile = {
  android?: EasSubmitAndroid;
};

type EasJson = {
  submit: {
    preview: EasSubmitProfile;
    production: EasSubmitProfile;
  };
};

describe('eas.json Android submit credentials', () => {
  const easJsonPath = join(__dirname, '../../eas.json');
  const raw = readFileSync(easJsonPath, 'utf8');
  const eas = JSON.parse(raw) as EasJson;

  it('uses GOOGLE_SERVICE_ACCOUNT_KEY_PATH for every Android submit profile', () => {
    expect(eas.submit.preview.android?.serviceAccountKeyPath).toBe(EAS_SUBMIT_ENV_VAR);
    expect(eas.submit.production.android?.serviceAccountKeyPath).toBe(EAS_SUBMIT_ENV_VAR);
  });

  it('does not reference another product Play credentials path', () => {
    expect(raw).not.toMatch(/tankroom/i);
    expect(raw).not.toMatch(/\/Users\/admin\/Dev\/Noctusoft\//);
  });
});

/**
 * Google Play gives a tester the highest build on any track they have joined. The household
 * uses the production-server build on the internal and closed (`alpha`) tracks, so a
 * test-server build submitted there would replace it on their phones. Test-server builds go
 * to open testing (`beta`), which a person joins on purpose.
 */
describe('eas.json Android submit tracks', () => {
  const eas = JSON.parse(readFileSync(join(__dirname, '../../eas.json'), 'utf8')) as EasJson;

  it('sends the test-server build to open testing', () => {
    expect(eas.submit.preview.android?.track).toBe('beta');
  });

  it('keeps the test-server build off every track the production-server build uses', () => {
    const productionTracks = [
      'internal',
      'alpha',
      'production',
      eas.submit.production.android?.track,
    ];
    expect(productionTracks).not.toContain(eas.submit.preview.android?.track);
  });

  it('sends the production-server build to closed testing, never to open testing', () => {
    expect(eas.submit.production.android?.track).toBe('alpha');
  });
});
