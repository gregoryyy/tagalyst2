import '../../src/content/utils';

describe('Pace', () => {
    const { Pace } = globalThis as any;
    let now = 0;
    beforeEach(() => {
        now = 1000;
        jest.spyOn(performance, 'now').mockImplementation(() => now);
    });
    afterEach(() => jest.restoreAllMocks());

    it('waits in proportion to what the work took', () => {
        const pace = new Pace(0.1);
        expect(pace.wait).toBe(0);
        expect(pace.run(() => { now += 20; return 'done'; })).toBe('done');
        expect(pace.wait).toBeCloseTo(180);
        now += 100;
        expect(pace.wait).toBeCloseTo(80);
        now += 100;
        expect(pace.wait).toBe(0);
    });

    it('never waits longer than two seconds or as said, and counts work that fails', () => {
        const pace = new Pace(0.05);
        expect(() => pace.run(() => { now += 5000; throw new Error('x'); })).toThrow('x');
        expect(pace.wait).toBe(2000);
        pace.add(5000);
        expect(pace.wait).toBe(2000);
        const rare = new Pace(0.005, 10000);
        rare.add(20);
        expect(rare.wait).toBeCloseTo(3980);
        rare.add(5000);
        expect(rare.wait).toBe(10000);
    });
});
