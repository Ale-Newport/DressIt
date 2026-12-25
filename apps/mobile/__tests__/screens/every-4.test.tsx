import { testScreens } from '../everyScreen';

jest.mock('expo-router', () => require('../screenHarness').mockExpoRouter());

testScreens(4, 4);
