import AsyncStorage from '@react-native-async-storage/async-storage';

const mockDeleted: string[] = [];
jest.mock('expo-image', () => ({ Image: { clearMemoryCache: jest.fn(), clearDiskCache: jest.fn(async () => true) } }));
jest.mock('expo-file-system', () => {
  class File {
    name: string;
    constructor(n: string) {
      this.name = n;
    }
    delete() {
      mockDeleted.push(this.name);
    }
  }
  class Directory {
    name: string;
    constructor(n: string) {
      this.name = n;
    }
    delete() {
      mockDeleted.push(`${this.name}/`);
    }
    list() {
      return [new Directory('ImagePicker'), new Directory('ImageManipulator'), new Directory('dressit-picked'), new Directory('dressit-lift'), new Directory('io.sentry'), new File('dressit-export-2026-12-09.json'), new File('describe-g1.jpg'), new File('other.bin')];
    }
  }
  return { File, Directory, Paths: { cache: '/cache' } };
});

import { Image } from 'expo-image';

import { forgetPreviousInstallSession, wipeLocalAccountData } from '@/lib/localData';

beforeEach(async () => {
  await AsyncStorage.clear();
  mockDeleted.length = 0;
});

describe('wipeLocalAccountData', () => {
  it("removes the account's drafts, onboarding progress, cached images and photo files, and keeps device settings", async () => {
    await AsyncStorage.multiSet([
      ['dressit.draft.v1.trip', '{"destination":"Roma"}'],
      ['dressit.draft.v1.register', '{"email":"ana@example.test"}'],
      ['dressit.onboarding.v1.user-1', '{}'],
      ['dressit.theme.preference', 'dark'],
      ['dressit.installed.v1', '1'],
    ]);
    await wipeLocalAccountData();
    expect([...(await AsyncStorage.getAllKeys())].sort()).toEqual(['dressit.installed.v1', 'dressit.theme.preference']);
    expect(Image.clearDiskCache).toHaveBeenCalled();
    expect(mockDeleted.sort()).toEqual(['ImageManipulator/', 'ImagePicker/', 'describe-g1.jpg', 'dressit-export-2026-12-09.json', 'dressit-lift/', 'dressit-picked/']);
  });
});

describe('forgetPreviousInstallSession', () => {
  it('forgets a Keychain session left by a previous installation', async () => {
    const clear = jest.fn(async () => {});
    await forgetPreviousInstallSession(async () => true, clear);
    expect(clear).toHaveBeenCalled();
    expect(await AsyncStorage.getItem('dressit.installed.v1')).toBe('1');
  });

  it('never signs out an app that is only being updated', async () => {
    await AsyncStorage.setItem('REACT_QUERY_OFFLINE_CACHE', '{}');
    const clear = jest.fn(async () => {});
    await forgetPreviousInstallSession(async () => true, clear);
    expect(clear).not.toHaveBeenCalled();
    await forgetPreviousInstallSession(async () => true, clear);
    expect(clear).not.toHaveBeenCalled();
  });
});
