import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
    vus: 50,
    duration: '30s',
};

const BASE_URL = __ENV.API_URL || 'http://api:8080';

const CONTEXTS = [
    'age_group=18-25&device=mobile&interests=electronics&interests=gaming',
    'age_group=26-35&device=desktop&interests=sport&interests=fashion',
    'age_group=50+&device=tablet&interests=books',
];

export function setup() {
    const res = http.get(`${BASE_URL}/api/v1/public/campaigns/active`);
    check(res, {
        'active campaign found': (r) => r.status === 200,
    });
    const campaign = res.json();
    return { campaignId: campaign.id };
}

export default function (data) {
    const query = CONTEXTS[(__VU + __ITER) % CONTEXTS.length];
    const res = http.get(
        `${BASE_URL}/api/v1/public/campaigns/${data.campaignId}/ads?${query}`
    );

    check(res, {
        'status is 200': (r) => r.status === 200,
        'latency is under 100ms': (r) => r.timings.duration < 100,
    });

    sleep(0.5);
}
