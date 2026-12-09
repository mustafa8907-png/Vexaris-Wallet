
use serde_json::Value;
use tauri::State;
use zeroize::Zeroizing;

use crate::crypto::{eip712, keys, mnemonic, signature};
use crate::state::AppState;

#[tauri::command]
pub fn personal_sign(
    state: State<'_, AppState>,
    message: String,
    account: String,
) -> Result<String, String> {
    let bytes = message_bytes(&message)?;
    with_wallet_key(&state, &account, |key| {
        signature::personal_sign(key, &bytes)
    })
}

#[tauri::command]
pub fn sign_typed_data(
    state: State<'_, AppState>,
    payload: String,
    account: String,
) -> Result<String, String> {
    let value: Value = serde_json::from_str(&payload)
        .map_err(|error| format!("Tip verisi JSON olarak okunamadı: {error}"))?;
    let digest = eip712::digest(&value)?;
    with_wallet_key(&state, &account, move |key| {
        signature::sign_digest(key, &digest)
    })
}

fn with_wallet_key<T>(
    state: &State<'_, AppState>,
    account: &str,
    sign: impl FnOnce(&[u8; 32]) -> Result<T, String>,
) -> Result<T, String> {
    let guard = state
        .inner
        .lock()
        .map_err(|_| "Oturum kilidi alınamadı")?;
    let session = guard
        .session
        .as_ref()
        .ok_or("Cüzdan kilitli — önce parolanla aç.")?;

    let seed = Zeroizing::new(mnemonic::seed_of(&session.mnemonic)?);
    let key = Zeroizing::new(keys::derive_evm_key(&seed[..])?);

    if !account
        .trim()
        .eq_ignore_ascii_case(&keys::address_from_key(&key)?)
    {
        return Err("İmzalama reddedildi: adres bu cüzdana ait değil.".into());
    }

    sign(&key)
}

fn message_bytes(value: &str) -> Result<Vec<u8>, String> {
    let trimmed = value.trim();
    let Some(digits) = trimmed
        .strip_prefix("0x")
        .or_else(|| trimmed.strip_prefix("0X"))
    else {
        return Ok(trimmed.as_bytes().to_vec());
    };
    if digits.is_empty() {
        return Ok(Vec::new());
    }
    if !digits.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Ok(trimmed.as_bytes().to_vec());
    }
    if digits.len() % 2 == 1 {
        return Err(format!("Heksadecimal uzunluğu tek sayıda olamaz: {value}"));
    }
    hex::decode(digits).map_err(|_| format!("Heksadecimal okunamadı: {value}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hex_prefixed_messages_decode_to_bytes() {
        assert_eq!(message_bytes("0x48656c6c6f").unwrap(), b"Hello");
        assert_eq!(message_bytes("0X48656C6C6F").unwrap(), b"Hello");
        assert_eq!(message_bytes("0x").unwrap(), Vec::<u8>::new());
    }

    #[test]
    fn odd_length_hex_messages_are_rejected() {
        assert!(message_bytes("0xf").is_err());
        assert!(message_bytes("0Xabc").is_err());
        assert!(message_bytes(" 0x123 ").is_err());
        assert_eq!(message_bytes("0xab").unwrap(), vec![0xAB]);
    }

    #[test]
    fn plain_text_stays_text_even_when_it_looks_like_hex() {
        assert_eq!(message_bytes("Hello").unwrap(), b"Hello");
        assert_eq!(message_bytes("abcdef01").unwrap(), b"abcdef01");
        assert_eq!(message_bytes("0xzz").unwrap(), b"0xzz");
        assert_eq!(
            message_bytes("  doğrulama ✓  ").unwrap(),
            "doğrulama ✓".as_bytes()
        );
    }
}
