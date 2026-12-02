use aes_gcm::{
    Aes256Gcm, KeyInit, Nonce,
    aead::{Aead, AeadCore, OsRng, Payload},
};
use zeroize::Zeroizing;

const FORMAT: &[u8] = b"ZHKU-LINUX\x01";
const NONCE_BYTES: usize = 12;
const KEYRING_ERROR: &str =
    "无法访问 Linux 系统密钥环，请安装并解锁 GNOME Keyring 后重试；本次仍可手动认证";

fn key(create: bool) -> Result<Zeroizing<Vec<u8>>, String> {
    // Both desktop entries share one key, but only ciphertext is written to disk.
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _lock = LOCK.lock().map_err(|_| KEYRING_ERROR)?;
    let entry = keyring::Entry::new("com.zhku.netautoauth", "credentials-aes256-gcm-v1")
        .map_err(|_| KEYRING_ERROR)?;
    match entry.get_secret() {
        Ok(bytes) if bytes.len() == 32 => Ok(Zeroizing::new(bytes)),
        Ok(_) => Err("系统密钥环中的凭据密钥无效，请重新配置".into()),
        Err(keyring::Error::NoEntry) if create => {
            let bytes = Zeroizing::new(Aes256Gcm::generate_key(&mut OsRng).to_vec());
            entry.set_secret(&bytes).map_err(|_| KEYRING_ERROR)?;
            Ok(bytes)
        }
        Err(keyring::Error::NoEntry) => {
            Err("系统密钥环中没有原凭据密钥，请删除保存的账号后重新配置".into())
        }
        Err(_) => Err(KEYRING_ERROR.into()),
    }
}

pub(super) fn crypt(bytes: &[u8], decrypt: bool) -> Result<Zeroizing<Vec<u8>>, String> {
    if decrypt {
        validate(bytes)?;
    }
    crypt_with_key(bytes, decrypt, &key(!decrypt)?)
}

fn validate(bytes: &[u8]) -> Result<(), String> {
    if !bytes.starts_with(FORMAT) || bytes.len() < FORMAT.len() + NONCE_BYTES + 16 {
        return Err("Linux 凭据文件格式无效，请删除保存的账号后重新配置".into());
    }
    Ok(())
}

fn crypt_with_key(bytes: &[u8], decrypt: bool, key: &[u8]) -> Result<Zeroizing<Vec<u8>>, String> {
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| "凭据密钥无效")?;
    if decrypt {
        validate(bytes)?;
        let nonce = Nonce::from_slice(&bytes[FORMAT.len()..FORMAT.len() + NONCE_BYTES]);
        cipher
            .decrypt(
                nonce,
                Payload {
                    msg: &bytes[FORMAT.len() + NONCE_BYTES..],
                    aad: FORMAT,
                },
            )
            .map(Zeroizing::new)
            .map_err(|_| "凭据校验失败，请使用保存凭据的 Linux 用户重新配置".into())
    } else {
        let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
        let encrypted = cipher
            .encrypt(
                &nonce,
                Payload {
                    msg: bytes,
                    aad: FORMAT,
                },
            )
            .map_err(|_| "无法加密凭据，凭据未保存")?;
        let mut output = Zeroizing::new(FORMAT.to_vec());
        output.extend_from_slice(&nonce);
        output.extend_from_slice(&encrypted);
        Ok(output)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encryption_uses_fresh_nonces_and_rejects_tampering_and_wrong_keys() {
        let key = [42; 32];
        let plain = b"example-password";
        let encrypted = crypt_with_key(plain, false, &key).unwrap();
        let second = crypt_with_key(plain, false, &key).unwrap();
        assert_ne!(*encrypted, *second);
        assert!(!encrypted.windows(plain.len()).any(|part| part == plain));
        assert_eq!(&*crypt_with_key(&encrypted, true, &key).unwrap(), plain);
        assert!(crypt_with_key(&encrypted, true, &[43; 32]).is_err());
        for index in [0, FORMAT.len(), encrypted.len() - 1] {
            let mut changed = encrypted.to_vec();
            changed[index] ^= 1;
            assert!(crypt_with_key(&changed, true, &key).is_err());
        }
        for length in 0..FORMAT.len() + NONCE_BYTES + 16 {
            assert!(crypt_with_key(&encrypted[..length], true, &key).is_err());
        }
    }
}
