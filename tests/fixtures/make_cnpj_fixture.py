"""Gera tests/fixtures/cnpj/*.zip: dados FICTÍCIOS no layout dos arquivos abertos do CNPJ (Receita Federal).
CSV com ";" e aspas, sem cabeçalho, em ISO-8859-1. CNPJs, nomes, telefones e e-mails são inventados.
Uso: python3 -I tests/fixtures/make_cnpj_fixture.py
"""
import os
import zipfile

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "cnpj")
os.makedirs(OUT, exist_ok=True)

def q(v):
    return '"' + str(v).replace('"', '""') + '"'

def est(basico, fantasia, situacao, inicio, cnae, sec, bairro, uf, mun, ddd, tel, email, log="RUA FICTICIA", num="100"):
    cols = [basico, "0001", "00", "1", fantasia, situacao, "20260101", "00", "", "", inicio, cnae, sec,
            "RUA", log, num, "", bairro, "98700000", uf, mun, ddd, tel, "", "", "", "", email, "", ""]
    return ";".join(q(c) for c in cols)

rows = [
    # Ijuí (código Receita 8657 fictício) — hamburgueria nova com fantasia
    est("11111111", "BRASA NOVA BURGER", "02", "20261120", "5611203", "", "CENTRO", "RS", "8657", "55", "999990001", "contato@brasanova.test"),
    # MEI sem fantasia: nome vem da razão social sem o CPF
    est("22222222", "", "02", "20261201", "5611203", "5620104", "JARDIM", "RS", "8657", "55", "33330002", "fulano@exemplo.test"),
    # Restaurante (outro CNAE) em Porto Alegre
    est("33333333", "CANTINA TESTE", "02", "20261010", "5611201", "", "CIDADE BAIXA", "RS", "8801", "51", "999990003", ""),
    # Baixada (situação 08): ignorada
    est("44444444", "BURGER FECHADO", "08", "20261115", "5611203", "", "CENTRO", "RS", "8657", "55", "999990004", ""),
    # Antiga (2020): fora da janela
    est("55555555", "LANCHES ANTIGOS", "02", "20200105", "5611203", "", "CENTRO", "RS", "8657", "55", "999990005", ""),
    # Salão em SP com CNAE secundário de lanchonete
    est("66666666", "SALAO E CAFE", "02", "20261105", "9602501", "5611203", "SE", "SP", "7107", "11", "999990006", ""),
    # Nome com acento (latin1)
    est("77777777", "AÇAÍ DA PRAÇA", "02", "20261125", "5611203", "", "CENTRO", "RS", "8657", "55", "999990007", ""),
]
empresas = [
    ";".join(q(c) for c in ["22222222", "FULANO DE TAL 12345678901", "2135", "50", "1000,00", "01", ""]),
    ";".join(q(c) for c in ["11111111", "BRASA NOVA COMERCIO DE ALIMENTOS LTDA", "2062", "49", "10000,00", "01", ""]),
]
municipios = [";".join(q(c) for c in ["8657", "IJUI"]), ";".join(q(c) for c in ["8801", "PORTO ALEGRE"]), ";".join(q(c) for c in ["7107", "SAO PAULO"])]

def write_zip(name, inner, lines):
    with zipfile.ZipFile(os.path.join(OUT, name), "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr(inner, ("\n".join(lines) + "\n").encode("latin-1"))

write_zip("Estabelecimentos0.zip", "K3241.K03200Y0.D61213.ESTABELE", rows)
write_zip("Empresas0.zip", "K3241.K03200Y0.D61213.EMPRECSV", empresas)
write_zip("Municipios.zip", "F.K03200$Z.D61213.MUNICCSV", municipios)
print(sorted(os.listdir(OUT)))
