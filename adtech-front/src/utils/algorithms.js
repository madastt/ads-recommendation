export const ALGORITHM_LABELS = {
    linucb: 'LinUCB',
    ucb: 'UCB1',
    thompson_sampling: 'Thompson Sampling',
    epsilon_greedy: 'Epsilon-Greedy',
    random: 'Random',
};

export const formatAlgorithmName = (id) => ALGORITHM_LABELS[id] || id || '—';
