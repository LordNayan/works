export function plainPublicText(text: string) {
    return !/[\u0000-\u0008\u000b\u000c\u000e-\u001f<>]|https?:\/\/|[\w.+-]+@[\w.-]+|bearer\s|-----BEGIN /i.test(
        text,
    );
}
