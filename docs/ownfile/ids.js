export const newId = () => crypto.randomUUID().replaceAll('-', '').slice(0, 16);
