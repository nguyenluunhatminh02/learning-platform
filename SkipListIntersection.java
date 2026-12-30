/**
 * Conjunction: skip-list vs linear merge.
 *
 * Đo 2 scenario:
 *  (1) Full intersection 2 list sorted — linear merge thường thắng in-memory (cache).
 *  (2) "Advance far" — khi 1 list nhảy docID rất xa, skip cắt được phần lớn bước.
 *
 * Trong Lucene, skip data chủ yếu thắng ở DISK-based index (tránh đọc block trung gian)
 * và khi postings không load hết vào RAM — không phải vì CPU so sánh nhanh hơn.
 */
public class SkipListIntersection {
    record Postings(int[] docIds, int[] skipTo) {}

    static int advance(Postings p, int j, int target) {
        int[] docs = p.docIds();
        int[] skip = p.skipTo();
        int n = docs.length;
        while (j < n && docs[j] < target) {
            int s = skip[j];
            if (s != -1 && s < n && docs[s] < target) j = s;
            else j++;
        }
        return j;
    }

    static int[] intersect(Postings a, Postings b) {
        int[] out = new int[Math.min(a.docIds().length, b.docIds().length)];
        int size = 0, i = 0, j = 0;
        int[] ad = a.docIds(), bd = b.docIds();
        while (i < ad.length && j < bd.length) {
            if (ad[i] < bd[j]) i = advance(a, i, bd[j]);
            else if (ad[i] > bd[j]) j = advance(b, j, ad[i]);
            else { out[size++] = ad[i]; i++; j++; }
        }
        int[] res = new int[size];
        System.arraycopy(out, 0, res, 0, size);
        return res;
    }

    static int[] intersectLinear(int[] a, int[] b) {
        int[] out = new int[Math.min(a.length, b.length)];
        int size = 0, i = 0, j = 0;
        while (i < a.length && j < b.length) {
            if (a[i] < b[j]) i++;
            else if (a[i] > b[j]) j++;
            else { out[size++] = a[i]; i++; j++; }
        }
        int[] res = new int[size];
        System.arraycopy(out, 0, res, 0, size);
        return res;
    }

    static int advanceLinearCount(int[] docs, int j, int target) {
        int steps = 0;
        while (j < docs.length && docs[j] < target) { j++; steps++; }
        return steps;
    }

    static int advanceSkipCount(Postings p, int j, int target) {
        int steps = 0;
        int[] docs = p.docIds();
        int[] skip = p.skipTo();
        int n = docs.length;
        while (j < n && docs[j] < target) {
            int s = skip[j];
            if (s != -1 && s < n && docs[s] < target) { j = s; steps++; }
            else { j++; steps++; }
        }
        return steps;
    }

    static int[] buildSkips(int[] docs, int block) {
        int n = docs.length;
        int[] skip = new int[n];
        for (int i = 0; i < n; i++)
            skip[i] = (i % block == 0 && i + block < n) ? i + block : -1;
        return skip;
    }

    public static void main(String[] args) {
        java.util.Random rng = new java.util.Random(42);

        // --- Scenario 1: full intersection, 2 list sparse cùng density ---
        final int N1 = 1_000_000, SPACE1 = 100_000_000, BLOCK = 128;
        int[] a1 = new int[N1], b1 = new int[N1];
        java.util.TreeSet<Integer> s1 = new java.util.TreeSet<>();
        while (s1.size() < N1) s1.add(rng.nextInt(SPACE1));
        int t = 0; for (int v : s1) a1[t++] = v;
        java.util.TreeSet<Integer> s2 = new java.util.TreeSet<>();
        while (s2.size() < N1) s2.add(rng.nextInt(SPACE1));
        t = 0; for (int v : s2) b1[t++] = v;
        Postings p1a = new Postings(a1, buildSkips(a1, BLOCK));
        Postings p1b = new Postings(b1, buildSkips(b1, BLOCK));

        for (int w = 0; w < 3; w++) { intersect(p1a, p1b); intersectLinear(a1, b1); }
        long bestS = Long.MAX_VALUE, bestL = Long.MAX_VALUE;
        int[] r1 = null, r2 = null;
        for (int run = 0; run < 8; run++) {
            long t0 = System.nanoTime(); r1 = intersect(p1a, p1b);
            long dt = System.nanoTime() - t0; if (dt < bestS) bestS = dt;
            t0 = System.nanoTime(); r2 = intersectLinear(a1, b1);
            dt = System.nanoTime() - t0; if (dt < bestL) bestL = dt;
        }
        System.out.println("=== Scenario 1: full intersection (in-memory) ===");
        System.out.printf("N=%d/list, space=%dM, block=%d%n", N1, SPACE1/1_000_000, BLOCK);
        System.out.printf("skip-list : %d matches in %.2f ms%n", r1.length, bestS/1e6);
        System.out.printf("linear    : %d matches in %.2f ms%n", r2.length, bestL/1e6);
        System.out.printf("speedup   : %.2fx  (linear thường thắng in-memory)%n", (double)bestL/bestS);
        System.out.printf("same? %s%n", java.util.Arrays.equals(r1, r2));

        // --- Scenario 2: advance-far — A rất thưa, B dày; đếm số bước ---
        final int SPACE2 = 100_000_000, NA = 1_000, NB = 5_000_000, BLOCK2 = 64;
        int[] a2 = new int[NA];
        java.util.TreeSet<Integer> sa = new java.util.TreeSet<>();
        while (sa.size() < NA) sa.add(rng.nextInt(SPACE2));
        t = 0; for (int v : sa) a2[t++] = v;
        int[] b2 = new int[NB];
        java.util.TreeSet<Integer> sb = new java.util.TreeSet<>();
        while (sb.size() < NB) sb.add(rng.nextInt(SPACE2));
        t = 0; for (int v : sb) b2[t++] = v;
        Postings p2b = new Postings(b2, buildSkips(b2, BLOCK2));

        long stepsLin = 0, stepsSkip = 0;
        for (int target : a2) {
            stepsLin += advanceLinearCount(b2, 0, target);
            stepsSkip += advanceSkipCount(p2b, 0, target);
        }
        System.out.println("\n=== Scenario 2: repeated 'advance to target' (seek pattern) ===");
        System.out.printf("A=%d rare seeks into B=%d dense, block=%d%n", NA, NB, BLOCK2);
        System.out.printf("linear steps : %,d%n", stepsLin);
        System.out.printf("skip steps   : %,d%n", stepsSkip);
        System.out.printf("step reduction: %.1fx fewer steps with skip%n",
                          (double) stepsLin / Math.max(stepsSkip, 1));
    }
}