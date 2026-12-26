// Sair da conta apaga os dados do aparelho; se ainda há coisa sem enviar, pergunta antes.
import { Alert } from 'react-native';

export function sairComConfirmacao(pendentes: number, sair: () => Promise<void>) {
  if (pendentes <= 0) {
    void sair();
    return;
  }
  Alert.alert(
    'Sair da conta?',
    `Ainda há ${pendentes} item(ns) neste aparelho que não foram enviados ao ERP. Se sair agora, eles serão apagados. Conecte à internet, espere o envio terminar e saia depois.`,
    [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Sair e apagar',
        style: 'destructive',
        onPress: () => {
          void sair();
        },
      },
    ],
  );
}
