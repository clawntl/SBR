// Accelerometer calibration (roadmap W-29, spec §5.3): an offset and a scale
// per sensor axis, a_cal = (a_raw - offset) * scale, fitted so that the mean
// of every still pose reads 1 g. No Arduino code: unit tested.
//
// The fit is Gauss-Newton on r_k = |D (a_k - b)| - 1 (D = diag(scale)), which
// needs a pose with each fitted axis up and one with it down: the angle jig's
// faces (±45, ±90, ±135, 180°; 0 isn't needed) give the two axes in the pitch plane; the
// robot on each ring's side gives the third. An axis without both faces keeps
// offset 0 and scale 1.
#pragma once

#include <math.h>
#include <stdint.h>

#include "est/Vec3.h"

struct AccelCal {
    Vec3 offset;                  // g
    Vec3 scale{1.0f, 1.0f, 1.0f};

    Vec3 apply(const Vec3 &a) const
    {
        return {(a.x - offset.x) * scale.x, (a.y - offset.y) * scale.y, (a.z - offset.z) * scale.z};
    }
};

enum class AccelFitResult : uint8_t { Ok, TooFew, NoFit, OutOfRange };

class AccelFit {
public:
    static constexpr int kMaxPoses      = 16;
    static constexpr float kFaceG       = 0.5f;   // an axis this far up or down is a face: a 45 deg pose counts for two
    static constexpr float kMinNormG    = 0.8f;   // a still pose reads near 1 g
    static constexpr float kMaxNormG    = 1.2f;
    static constexpr float kMaxOffsetG  = 0.1f;   // wide: a working sensor is far inside these two
    static constexpr float kMaxScaleErr = 0.05f;
    static constexpr float kMaxRmsG     = 0.01f;  // after the fit: a pose that moved, or a bent jig

    void clear() { n_ = 0; }

    // Mean raw accel of one still pose, g. False if full or nowhere near 1 g.
    bool add(const Vec3 &a)
    {
        const float m = norm(a);
        if (n_ >= kMaxPoses || !(m >= kMinNormG && m <= kMaxNormG)) return false;
        pose_[n_++] = a;
        return true;
    }

    int count() const { return n_; }
    const Vec3 &pose(int i) const { return pose_[i]; }

    // Bit per face seen: 0 +x, 1 -x, 2 +y, 3 -y, 4 +z, 5 -z.
    static uint8_t faceOf(const Vec3 &a)
    {
        const float v[3] = {a.x, a.y, a.z};
        uint8_t f = 0;
        for (int i = 0; i < 3; ++i) {
            if (v[i] > kFaceG) f |= 1u << (2 * i);
            if (v[i] < -kFaceG) f |= 1u << (2 * i + 1);
        }
        return f;
    }
    uint8_t faces() const
    {
        uint8_t f = 0;
        for (int i = 0; i < n_; ++i) f |= faceOf(pose_[i]);
        return f;
    }
    // Bit per axis with both faces: those the fit calibrates.
    uint8_t axes() const
    {
        const uint8_t f = faces();
        uint8_t a = 0;
        for (int i = 0; i < 3; ++i) {
            if (((f >> (2 * i)) & 3u) == 3u) a |= 1u << i;
        }
        return a;
    }

    // rms: residual |a_cal| - 1 over the poses, g (Ok and OutOfRange).
    AccelFitResult fit(AccelCal &out, float &rms) const
    {
        const uint8_t ax = axes();
        int idx[3], m = 0;
        for (int i = 0; i < 3; ++i) idx[i] = (ax >> i) & 1u ? m++ : -1;
        if (m == 0) return AccelFitResult::TooFew;
        const int np = 2 * m;  // offset, then scale, per fitted axis
        if (n_ < np) return AccelFitResult::TooFew;

        double b[3] = {0, 0, 0}, s[3] = {1, 1, 1};
        for (int it = 0; it < kIterations; ++it) {
            double A[6][7] = {};
            for (int k = 0; k < n_; ++k) {
                const double a[3] = {pose_[k].x, pose_[k].y, pose_[k].z};
                double d[3], v[3];
                for (int i = 0; i < 3; ++i) {
                    d[i] = a[i] - b[i];
                    v[i] = s[i] * d[i];
                }
                const double len = sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
                const double r   = len - 1.0;
                double J[6];
                for (int i = 0; i < 3; ++i) {
                    if (idx[i] < 0) continue;
                    J[idx[i]]     = -s[i] * v[i] / len;  // d r / d offset_i
                    J[m + idx[i]] = d[i] * v[i] / len;   // d r / d scale_i
                }
                for (int p = 0; p < np; ++p) {
                    for (int q = 0; q < np; ++q) A[p][q] += J[p] * J[q];
                    A[p][np] -= J[p] * r;
                }
            }
            double step[6];
            if (!solve(A, np, step)) return AccelFitResult::NoFit;
            double big = 0;
            for (int i = 0; i < 3; ++i) {
                if (idx[i] < 0) continue;
                b[i] += step[idx[i]];
                s[i] += step[m + idx[i]];
                big = fmax(big, fmax(fabs(step[idx[i]]), fabs(step[m + idx[i]])));
            }
            if (!(big < 1.0)) return AccelFitResult::NoFit;  // diverging, or NaN
            if (big < 1e-9) break;
        }

        out.offset = Vec3(static_cast<float>(b[0]), static_cast<float>(b[1]), static_cast<float>(b[2]));
        out.scale  = Vec3(static_cast<float>(s[0]), static_cast<float>(s[1]), static_cast<float>(s[2]));
        double sq = 0;
        for (int k = 0; k < n_; ++k) {
            const double r = norm(out.apply(pose_[k])) - 1.0;
            sq += r * r;
        }
        rms = static_cast<float>(sqrt(sq / n_));
        for (int i = 0; i < 3; ++i) {
            if (fabs(b[i]) > kMaxOffsetG || fabs(s[i] - 1.0) > kMaxScaleErr) return AccelFitResult::OutOfRange;
        }
        return rms > kMaxRmsG ? AccelFitResult::OutOfRange : AccelFitResult::Ok;
    }

private:
    static constexpr int kIterations = 20;

    // Gaussian elimination with partial pivoting on the n x (n+1) augmented matrix.
    static bool solve(double A[6][7], int n, double x[6])
    {
        for (int c = 0; c < n; ++c) {
            int p = c;
            for (int r = c + 1; r < n; ++r) {
                if (fabs(A[r][c]) > fabs(A[p][c])) p = r;
            }
            if (!(fabs(A[p][c]) > 1e-12)) return false;
            if (p != c) {
                for (int k = 0; k <= n; ++k) {
                    const double t = A[c][k];
                    A[c][k]        = A[p][k];
                    A[p][k]        = t;
                }
            }
            for (int r = c + 1; r < n; ++r) {
                const double f = A[r][c] / A[c][c];
                for (int k = c; k <= n; ++k) A[r][k] -= f * A[c][k];
            }
        }
        for (int r = n - 1; r >= 0; --r) {
            double v = A[r][n];
            for (int k = r + 1; k < n; ++k) v -= A[r][k] * x[k];
            x[r] = v / A[r][r];
        }
        return true;
    }

    Vec3 pose_[kMaxPoses];
    int n_ = 0;
};
